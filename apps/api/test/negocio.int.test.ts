import { MODULOS, ROLES, inicioSemana, puede, sesionSchema, type Rol } from '@quixote/shared';
import argon2 from 'argon2';
import { sql } from 'kysely';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccesoService } from '../src/acceso/servicio.js';
import { createDb, withTenant } from '../src/db/index.js';
import { createMigrator } from '../src/db/migrator.js';
import { createApp } from '../src/http/app.js';
import { createNegocioService } from '../src/negocio/servicio.js';

// Solo contra un Postgres local (el servicio del CI): nunca contra Neon.
const url = process.env.TEST_DATABASE_URL;
if (!url || !/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  throw new Error('TEST_DATABASE_URL tiene que apuntar a un Postgres local');
}
const db = createDb(url, 4);
const PASSWORD = 'contraseña del dueño de prueba';
// Cada corrida (y su reintento) usa sus propios mails e IPs: la base es compartida.
const corrida = `${String(Date.now())}-${String(Math.random()).slice(2, 8)}`;
let ipN = 0;
const nuevaIp = () =>
  `10.${String(100 + Math.floor(Math.random() * 100))}.${String(ipN++ % 250)}.9`;

const TABLAS = [
  'empresas',
  'servicios',
  'clientes',
  'presupuestos',
  'presupuesto_items',
  'proyectos',
  'proyecto_miembros',
  'tareas',
  'hitos',
  'horas',
  'cronometros',
] as const;

let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  expect((await createMigrator(db).migrateToLatest()).error).toBeUndefined();
  app = createApp({
    logger: pino({ level: 'silent' }),
    health: { pingDb: () => Promise.resolve(true), version: 'test' },
    negocio: createNegocioService(db),
    acceso: {
      service: createAccesoService(db, 'secreto-de-prueba-de-al-menos-32-caracteres'),
      verifyTurnstile: () => Promise.resolve(true),
      ownerPasswordHash: await argon2.hash(PASSWORD, { memoryCost: 8192, timeCost: 1 }),
      webUrl: 'http://localhost:5190',
      secureCookies: false,
    },
  });
});
afterAll(() => db.destroy());

async function invitado(nombre: string) {
  const email = `${nombre}-${corrida}@prueba.com`;
  await request(app)
    .post('/api/acceso/pedidos')
    .set('X-Forwarded-For', nuevaIp())
    .send({ nombre, email, empresa: `${nombre} SA`, turnstileToken: 'ok' })
    .expect(201);
  const dueno = request.agent(app);
  await dueno.post('/api/admin/sesion').send({ password: PASSWORD }).expect(201);
  const pedidos = (await dueno.get('/api/admin/pedidos').expect(200)).body as {
    id: string;
    email: string;
  }[];
  const pedido = pedidos.find((p) => p.email === email);
  if (!pedido) throw new Error('No apareció el pedido');
  const { enlace } = (await dueno.post(`/api/admin/pedidos/${pedido.id}/invitacion`).expect(201))
    .body as { enlace: string };
  const agent = request.agent(app);
  await agent
    .post('/api/acceso/invitacion')
    .send({ token: enlace.split('#')[1] ?? '' })
    .expect(201);
  const sesion = sesionSchema.parse((await agent.get('/api/sesion').expect(200)).body);
  return { agent, sesion };
}

const verComo = (agent: request.Agent, rol: Rol | null) =>
  agent.put('/api/sesion/ver-como').send({ rol }).expect(200);

type Proyecto = { id: string; nombre: string; cliente: { id: string }; consumo: number | null };

describe('cuenta de ejemplo', () => {
  it('trae empresa, servicios, clientes, presupuestos, proyectos y horas', async () => {
    const { agent } = await invitado('semilla');
    const puesta = (await agent.get('/api/puesta-en-marcha').expect(200)).body as {
      empresa: { letras: string[] };
      avance: number;
    };
    expect(puesta.empresa.letras).toEqual(['A', 'B']);
    expect(puesta.avance).toBe(1);
    expect((await agent.get('/api/clientes').expect(200)).body).toHaveLength(5);
    expect((await agent.get('/api/presupuestos').expect(200)).body).toHaveLength(2);
    const proyectos = (await agent.get('/api/proyectos').expect(200)).body as Proyecto[];
    expect(proyectos).toHaveLength(3);
    expect(proyectos.find((p) => p.nombre.startsWith('Tienda'))?.consumo).toBeGreaterThan(0.4);
  });
});

describe('aislamiento entre cuentas (RLS) en las tablas nuevas', () => {
  it('ninguna tabla deja leer filas de otra cuenta ni nada sin cuenta', async () => {
    const a = await invitado('rls-a');
    const b = await invitado('rls-b');
    for (const tabla of TABLAS) {
      const deB = await withTenant(db, a.sesion.cuenta.id, (trx) =>
        trx
          .selectFrom(tabla)
          .select('tenant_id')
          .where('tenant_id', '=', b.sesion.cuenta.id)
          .execute(),
      );
      expect(deB, tabla).toHaveLength(0);
      const sinCuenta = await db.transaction().execute(async (trx) => {
        await sql`set local role quixote_app`.execute(trx);
        return trx.selectFrom(tabla).select('tenant_id').execute();
      });
      expect(sinCuenta, tabla).toHaveLength(0);
    }
    await expect(
      withTenant(db, a.sesion.cuenta.id, (trx) =>
        trx
          .insertInto('clientes')
          .values({ tenant_id: b.sesion.cuenta.id, nombre: 'intruso' })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('no se puede apuntar a un cliente o proyecto de otra cuenta', async () => {
    const a = await invitado('fk-a');
    const b = await invitado('fk-b');
    const [clienteB] = (await b.agent.get('/api/clientes').expect(200)).body as { id: string }[];
    const [proyectoB] = (await b.agent.get('/api/proyectos').expect(200)).body as Proyecto[];
    const res = await a.agent
      .post('/api/proyectos')
      .send({ clienteId: clienteB?.id, nombre: 'Robado', tipoFacturacion: 'horas' });
    expect(res.status).toBe(400);
    expect((await a.agent.get(`/api/proyectos/${proyectoB?.id ?? ''}`)).status).toBe(404);
    const hoy = new Date().toISOString().slice(0, 10);
    const hora = await a.agent
      .post('/api/horas')
      .send({ proyectoId: proyectoB?.id, fecha: hoy, minutos: 60, descripcion: 'x' });
    expect(hora.status).toBe(404);
  });
});

describe('permisos por rol', () => {
  it('cada rol entra a cada módulo solo si su permiso lo deja', async () => {
    const { agent } = await invitado('roles');
    const hoy = new Date().toISOString().slice(0, 10);
    const rutas: [string, (typeof MODULOS)[number]][] = [
      ['/api/puesta-en-marcha', 'configuracion'],
      ['/api/clientes', 'clientes'],
      ['/api/presupuestos', 'clientes'],
      ['/api/proyectos', 'proyectos'],
      [`/api/horas?desde=${hoy}`, 'horas'],
    ];
    for (const rol of ROLES) {
      await verComo(agent, rol === 'duenio' ? null : rol);
      for (const [ruta, modulo] of rutas) {
        const esperado = puede(rol, modulo) ? 200 : 403;
        expect((await agent.get(ruta)).status, `${rol} ${ruta}`).toBe(esperado);
      }
      const alta = await agent.post('/api/clientes').send({ nombre: `Cliente de ${rol}` });
      expect(alta.status, `${rol} alta cliente`).toBe(puede(rol, 'clientes', 'editar') ? 201 : 403);
    }
  });
});

describe('P0 · puesta en marcha y clientes', () => {
  it('la condición frente al IVA decide las letras y el CUIT se valida', async () => {
    const { agent } = await invitado('p0');
    await agent
      .put('/api/empresa')
      .send({ razonSocial: 'Estudio P0', cuit: '20-12345678-6', condicionIva: 'monotributo' })
      .expect(204);
    const puesta = (await agent.get('/api/puesta-en-marcha').expect(200)).body as {
      empresa: { letras: string[]; cuit: string };
    };
    expect(puesta.empresa).toMatchObject({ letras: ['C'], cuit: '20123456786' });
    await agent
      .put('/api/empresa')
      .send({ razonSocial: 'Estudio P0', cuit: '20123456787', condicionIva: 'monotributo' })
      .expect(400);
  });

  it('no repite un CUIT y la importación saltea los repetidos', async () => {
    const { agent } = await invitado('csv');
    await agent.post('/api/clientes').send({ nombre: 'Uno', cuit: '20123456786' }).expect(201);
    const dup = await agent.post('/api/clientes').send({ nombre: 'Otro', cuit: '20-12345678-6' });
    expect(dup.status).toBe(409);
    const r = await agent
      .post('/api/clientes/importar')
      .send({
        clientes: [
          { nombre: 'Repetido', cuit: '20123456786' },
          { nombre: 'Nuevo A' },
          { nombre: 'Nuevo B', cuit: '20333333334' },
        ],
      })
      .expect(201);
    expect(r.body).toEqual({ importados: 2, salteados: 1 });
  });
});

describe('P1 · presupuesto aceptado → proyecto', () => {
  it('crea el proyecto con el monto, las horas y las tareas del servicio', async () => {
    const { agent } = await invitado('p1');
    const [cliente] = (await agent.get('/api/clientes').expect(200)).body as { id: string }[];
    const servicios = (await agent.get('/api/servicios').expect(200)).body as {
      id: string;
      nombre: string;
      tareasSugeridas: string[];
    }[];
    const consultoria = servicios.find((s) => s.nombre === 'Consultoría');
    const { id } = (
      await agent
        .post('/api/presupuestos')
        .send({
          clienteId: cliente?.id,
          titulo: 'Auditoría',
          tipoFacturacion: 'cerrado',
          servicioId: consultoria?.id,
          horasEstimadas: 10,
          items: [
            { descripcion: 'Diagnóstico', cantidad: 1, precioUnitario: 100000 },
            { descripcion: 'Horas', cantidad: 2, precioUnitario: 25000.5 },
          ],
        })
        .expect(201)
    ).body as { id: string };
    const lista = (await agent.get('/api/presupuestos').expect(200)).body as {
      id: string;
      numero: number;
      total: number;
    }[];
    expect(lista.find((p) => p.id === id)).toMatchObject({ numero: 3, total: 150001 });
    const { proyectoId } = (await agent.post(`/api/presupuestos/${id}/aceptar`).expect(201))
      .body as { proyectoId: string };
    await agent.post(`/api/presupuestos/${id}/aceptar`).expect(409);
    const p = (await agent.get(`/api/proyectos/${proyectoId}`).expect(200)).body as {
      origen: string;
      presupuestoMonto: number;
      presupuestoHoras: number;
      tarifaHora: number;
      tareas: { nombre: string }[];
    };
    expect(p).toMatchObject({
      origen: 'presupuesto',
      presupuestoMonto: 150001,
      presupuestoHoras: 10,
      tarifaHora: 25000,
    });
    expect(p.tareas.map((t) => t.nombre)).toEqual(consultoria?.tareasSugeridas);
  });
});

describe('P2 · horas', () => {
  it('el miembro carga en sus proyectos, envía la semana y el líder aprueba', async () => {
    const { agent } = await invitado('p2');
    const hoy = new Date().toISOString().slice(0, 10);
    await verComo(agent, 'miembro');
    const visibles = (await agent.get('/api/proyectos').expect(200)).body as Proyecto[];
    expect(visibles.map((p) => p.nombre).sort()).toEqual([
      'Tienda online La Espiga',
      'Turnos online',
    ]);
    await agent.get(`/api/horas?desde=${hoy}&alcance=equipo`).expect(403);

    const tienda = visibles.find((p) => p.nombre.startsWith('Tienda'));
    const { id } = (
      await agent
        .post('/api/horas')
        .send({ proyectoId: tienda?.id, fecha: hoy, minutos: 90, descripcion: 'Ajustes de diseño' })
        .expect(201)
    ).body as { id: string };
    const enviadas = (await agent.post('/api/horas/enviar').send({ desde: hoy }).expect(200))
      .body as {
      enviadas: number;
    };
    expect(enviadas.enviadas).toBeGreaterThanOrEqual(1);
    await agent.delete(`/api/horas/${id}`).expect(409);
    await agent
      .post('/api/horas/revisar')
      .send({ ids: [id], aprobar: true })
      .expect(403);

    await verComo(agent, 'lider');
    const equipo = (await agent.get(`/api/horas?desde=${hoy}&alcance=equipo`).expect(200)).body as {
      id: string;
      estado: string;
      tarifaHora: number;
    }[];
    const mia = equipo.find((h) => h.id === id);
    expect(mia).toMatchObject({ estado: 'enviada', tarifaHora: 15000 });
    await agent
      .post('/api/horas/revisar')
      .send({ ids: [id], aprobar: false })
      .expect(400);
    const r = (
      await agent
        .post('/api/horas/revisar')
        .send({ ids: [id], aprobar: true })
        .expect(200)
    ).body as { revisadas: number };
    expect(r.revisadas).toBe(1);

    await verComo(agent, 'miembro');
    const mias = (await agent.get(`/api/horas?desde=${inicioSemana(hoy)}`).expect(200)).body as {
      id: string;
      estado: string;
    }[];
    expect(mias.find((h) => h.id === id)?.estado).toBe('aprobada');
  });

  it('el miembro ve sus proyectos sin tarifas ni montos', async () => {
    const { agent } = await invitado('p1-montos');
    await verComo(agent, 'miembro');
    const lista = (await agent.get('/api/proyectos').expect(200)).body as {
      id: string;
      presupuestoMonto: number | null;
    }[];
    expect(lista.length).toBeGreaterThan(0);
    for (const { id, presupuestoMonto } of lista) {
      expect(presupuestoMonto).toBeNull();
      const p = (await agent.get(`/api/proyectos/${id}`).expect(200)).body as {
        tarifaHora: number | null;
        miembros: { tarifaHora: number | null }[];
        hitos: { monto: number | null }[];
      };
      expect(p.tarifaHora).toBeNull();
      expect(p.miembros.every((m) => m.tarifaHora === null)).toBe(true);
      expect(p.hitos.every((h) => h.monto === null)).toBe(true);
    }
  });

  it('el miembro no carga horas en un proyecto ajeno', async () => {
    const { agent } = await invitado('p2-ajeno');
    const todos = (await agent.get('/api/proyectos').expect(200)).body as Proyecto[];
    const ajeno = todos.find((p) => p.nombre.startsWith('Consultoría'));
    await verComo(agent, 'miembro');
    const hoy = new Date().toISOString().slice(0, 10);
    const res = await agent
      .post('/api/horas')
      .send({ proyectoId: ajeno?.id, fecha: hoy, minutos: 60, descripcion: 'x' });
    expect(res.status).toBe(404);
  });

  it('el cronómetro es uno por persona y al pararlo deja un registro', async () => {
    const { agent } = await invitado('crono');
    const [proyecto] = (await agent.get('/api/horas/proyectos').expect(200)).body as {
      id: string;
    }[];
    await agent
      .post('/api/cronometro')
      .send({ proyectoId: proyecto?.id, descripcion: 'Reunión' })
      .expect(201);
    await agent.post('/api/cronometro').send({ proyectoId: proyecto?.id }).expect(409);
    expect((await agent.get('/api/cronometro').expect(200)).body).toMatchObject({
      descripcion: 'Reunión',
    });
    const r = (await agent.post('/api/cronometro/parar').send({}).expect(201)).body as {
      minutos: number;
    };
    expect(r.minutos).toBe(1);
    expect((await agent.get('/api/cronometro').expect(200)).body).toBeNull();
  });
});
