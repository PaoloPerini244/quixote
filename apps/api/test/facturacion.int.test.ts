import { MODULOS, ROLES, puede, sesionSchema, type Facturable, type Rol } from '@quixote/shared';
import argon2 from 'argon2';
import { sql } from 'kysely';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccesoService } from '../src/acceso/servicio.js';
import { createDb, withTenant } from '../src/db/index.js';
import { createMigrator } from '../src/db/migrator.js';
import { createFacturacionService } from '../src/facturacion/servicio.js';
import { createApp } from '../src/http/app.js';
import { createBandejaMailer } from '../src/mail.js';
import { createNegocioService } from '../src/negocio/servicio.js';

// Solo contra un Postgres local (el servicio del CI): nunca contra Neon.
const url = process.env.TEST_DATABASE_URL;
if (!url || !/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  throw new Error('TEST_DATABASE_URL tiene que apuntar a un Postgres local');
}
const db = createDb(url, 6);
const PASSWORD = 'contraseña del dueño de prueba';
// Cada corrida (y su reintento) usa sus propios mails e IPs: la base es compartida.
const corrida = `${String(Date.now())}-${String(Math.random()).slice(2, 8)}`;
let ipN = 0;
const nuevaIp = () => `10.${String(200 + Math.floor(Math.random() * 50))}.${String(ipN++ % 250)}.7`;
const mailer = createBandejaMailer();

const TABLAS = ['talonarios', 'numeradores', 'comprobantes', 'comprobante_items'] as const;

let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  expect((await createMigrator(db).migrateToLatest()).error).toBeUndefined();
  app = createApp({
    logger: pino({ level: 'silent' }),
    health: { pingDb: () => Promise.resolve(true), version: 'test' },
    negocio: createNegocioService(db),
    facturacion: createFacturacionService(db, mailer),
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
  return { agent, sesion, email };
}

const verComo = (agent: request.Agent, rol: Rol | null) =>
  agent.put('/api/sesion/ver-como').send({ rol }).expect(200);

type Talonario = { id: string; puntoVenta: number };
type Detalle = {
  id: string;
  tipo: string;
  letra: string;
  numero: number | null;
  estado: string;
  neto: number;
  iva: number;
  total: number;
  items: { cantidad: number; precioUnitario: number }[];
  horas: number;
  hitos: number;
};

async function talonario(agent: request.Agent) {
  const [t] = (await agent.get('/api/talonarios').expect(200)).body as Talonario[];
  if (!t) throw new Error('La cuenta de ejemplo no trae talonario');
  return t;
}

/** Borrador a mano para el primer cliente de la cuenta. */
async function borradorManual(agent: request.Agent, precio = 1000) {
  const [cliente] = (await agent.get('/api/clientes').expect(200)).body as { id: string }[];
  const t = await talonario(agent);
  const { id } = (
    await agent
      .post('/api/comprobantes')
      .send({
        clienteId: cliente?.id,
        talonarioId: t.id,
        items: [{ descripcion: 'Consultoría', cantidad: 2, precioUnitario: precio }],
      })
      .expect(201)
  ).body as { id: string };
  return id;
}

describe('aislamiento entre cuentas (RLS) en las tablas de facturación', () => {
  it('ninguna tabla deja leer filas de otra cuenta ni nada sin cuenta', async () => {
    const a = await invitado('fac-rls-a');
    const b = await invitado('fac-rls-b');
    const id = await borradorManual(b.agent);
    await b.agent.post(`/api/comprobantes/${id}/emitir`).expect(200);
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
  });

  it('no se factura a un cliente ni con un talonario de otra cuenta', async () => {
    const a = await invitado('fac-fk-a');
    const b = await invitado('fac-fk-b');
    const [clienteB] = (await b.agent.get('/api/clientes').expect(200)).body as { id: string }[];
    const [clienteA] = (await a.agent.get('/api/clientes').expect(200)).body as { id: string }[];
    const tA = await talonario(a.agent);
    const tB = await talonario(b.agent);
    const item = [{ descripcion: 'Intruso', cantidad: 1, precioUnitario: 1 }];
    const conClienteAjeno = await a.agent
      .post('/api/comprobantes')
      .send({ clienteId: clienteB?.id, talonarioId: tA.id, items: item });
    expect(conClienteAjeno.status).toBe(400);
    const conTalonarioAjeno = await a.agent
      .post('/api/comprobantes')
      .send({ clienteId: clienteA?.id, talonarioId: tB.id, items: item });
    expect(conTalonarioAjeno.status).toBe(400);
    const deB = await borradorManual(b.agent);
    expect((await a.agent.get(`/api/comprobantes/${deB}`)).status).toBe(404);
    expect((await a.agent.post(`/api/comprobantes/${deB}/emitir`)).status).toBe(404);
  });
});

describe('permisos por rol en facturación', () => {
  it('cada rol ve, arma o no entra según su permiso', async () => {
    const { agent } = await invitado('fac-roles');
    const t = await talonario(agent);
    const [cliente] = (await agent.get('/api/clientes').expect(200)).body as { id: string }[];
    const rutas: [string, (typeof MODULOS)[number], 'ver' | 'editar'][] = [
      ['/api/comprobantes', 'facturacion', 'ver'],
      ['/api/talonarios', 'facturacion', 'ver'],
      ['/api/facturable', 'facturacion', 'editar'],
    ];
    for (const rol of ROLES) {
      await verComo(agent, rol === 'duenio' ? null : rol);
      for (const [ruta, modulo, acceso] of rutas) {
        const esperado = puede(rol, modulo, acceso) ? 200 : 403;
        expect((await agent.get(ruta)).status, `${rol} ${ruta}`).toBe(esperado);
      }
      const alta = await agent.post('/api/comprobantes').send({
        clienteId: cliente?.id,
        talonarioId: t.id,
        items: [{ descripcion: `Ítem de ${rol}`, cantidad: 1, precioUnitario: 10 }],
      });
      expect(alta.status, `${rol} borrador`).toBe(puede(rol, 'facturacion', 'editar') ? 201 : 403);
      const talon = await agent
        .post('/api/talonarios')
        .send({ puntoVenta: 100 + ROLES.indexOf(rol), descripcion: `De ${rol}` });
      expect(talon.status, `${rol} talonario`).toBe(
        puede(rol, 'configuracion', 'editar') ? 201 : 403,
      );
    }
  });
});

describe('P3 · facturación', () => {
  it('horas aprobadas e hito cumplido → borrador → emitida, inmutable, PDF y mail', async () => {
    const { agent, sesion, email } = await invitado('fac-p3');
    const puesta = (await agent.get('/api/puesta-en-marcha').expect(200)).body as {
      pasos: { clave: string; hecho: boolean }[];
    };
    expect(puesta.pasos.find((p) => p.clave === 'talonario')?.hecho).toBe(true);

    const facturable = (await agent.get('/api/facturable').expect(200)).body as Facturable[];
    const tienda = facturable.find((f) => f.proyecto.nombre.startsWith('Tienda'));
    const conHito = facturable.find((f) => f.hitos.length > 0);
    expect(tienda?.horas).toHaveLength(10);
    expect(conHito).toBeDefined();
    const t = await talonario(agent);

    // Borrador desde las horas: una línea por tarea y tarifa; La Espiga es inscripta → A.
    const { id } = (
      await agent
        .post('/api/comprobantes/desde-proyecto')
        .send({
          proyectoId: tienda?.proyecto.id,
          talonarioId: t.id,
          horaIds: tienda?.horas.map((h) => h.id),
        })
        .expect(201)
    ).body as { id: string };
    let c = (await agent.get(`/api/comprobantes/${id}`).expect(200)).body as Detalle;
    expect(c).toMatchObject({ letra: 'A', estado: 'borrador', numero: null, horas: 10 });
    expect(c).toMatchObject({ neto: 810000, iva: 170100, total: 980100 });

    // Las horas tomadas ya no aparecen para facturar ni se pueden tomar dos veces.
    const despues = (await agent.get('/api/facturable').expect(200)).body as Facturable[];
    expect(despues.find((f) => f.proyecto.id === tienda?.proyecto.id)).toBeUndefined();
    const doble = await agent.post('/api/comprobantes/desde-proyecto').send({
      proyectoId: tienda?.proyecto.id,
      talonarioId: t.id,
      horaIds: tienda?.horas.map((h) => h.id),
    });
    expect(doble.status).toBe(409);

    // Emitir: número 1 del talonario, y desde ahí no se cambia ni se borra.
    c = (await agent.post(`/api/comprobantes/${id}/emitir`).expect(200)).body as Detalle;
    expect(c).toMatchObject({ estado: 'emitido', numero: 1 });
    expect((await agent.delete(`/api/comprobantes/${id}`)).status).toBe(409);
    expect((await agent.post(`/api/comprobantes/${id}/emitir`)).status).toBe(409);
    await expect(
      withTenant(db, sesion.cuenta.id, (trx) =>
        trx.updateTable('comprobantes').set({ total: 1 }).where('id', '=', id).execute(),
      ),
    ).rejects.toThrow(/no se modifica/);
    await expect(
      withTenant(db, sesion.cuenta.id, (trx) =>
        trx.deleteFrom('comprobante_items').where('comprobante_id', '=', id).execute(),
      ),
    ).rejects.toThrow(/no se modifican/);

    // Hito: borrador, se borra (el hito queda libre otra vez) y se vuelve a facturar.
    const hito = conHito?.hitos[0];
    const desdeHito = {
      proyectoId: conHito?.proyecto.id,
      talonarioId: t.id,
      hitoIds: [hito?.id],
    };
    const { id: h1 } = (
      await agent.post('/api/comprobantes/desde-proyecto').send(desdeHito).expect(201)
    ).body as { id: string };
    await agent.delete(`/api/comprobantes/${h1}`).expect(204);
    const { id: h2 } = (
      await agent.post('/api/comprobantes/desde-proyecto').send(desdeHito).expect(201)
    ).body as { id: string };
    const emitidaHito = (await agent.post(`/api/comprobantes/${h2}/emitir`).expect(200))
      .body as Detalle;
    expect(emitidaHito.hitos).toBe(1);
    const proyecto = (await agent.get(`/api/proyectos/${conHito?.proyecto.id ?? ''}`).expect(200))
      .body as { hitos: { id: string; estado: string }[] };
    expect(proyecto.hitos.find((x) => x.id === hito?.id)?.estado).toBe('facturado');

    // PDF y mail: en la demo, el mail le llega al dueño de la cuenta con el PDF adjunto.
    const pdf = await agent.get(`/api/comprobantes/${id}/pdf`).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    const { enviadoA } = (await agent.post(`/api/comprobantes/${id}/enviar`).expect(200)).body as {
      enviadoA: string;
    };
    expect(enviadoA).toBe(email);
    const mail = mailer.bandeja.find((m) => m.to === email);
    expect(mail?.subject).toContain('Factura A 0001-00000001');
    expect(mail?.adjuntos?.[0]?.nombre).toBe('factura-A-0001-00000001.pdf');
    const resumen = (await agent.get(`/api/comprobantes/${id}`).expect(200)).body as {
      enviadoA: string;
    };
    expect(resumen.enviadoA).toBe(email);
  });

  it('notas de crédito y débito con su propia numeración y tope en la factura', async () => {
    const { agent } = await invitado('fac-notas');
    const id = await borradorManual(agent, 1000);
    const factura = (await agent.post(`/api/comprobantes/${id}/emitir`).expect(200))
      .body as Detalle;
    const item = (precio: number) => [
      { descripcion: 'Ajuste', cantidad: 1, precioUnitario: precio },
    ];

    const demasiado = await agent
      .post(`/api/comprobantes/${id}/notas`)
      .send({ tipo: 'nota_credito', items: item(factura.neto + 1) });
    expect(demasiado.status).toBe(400);

    const { id: nc } = (
      await agent
        .post(`/api/comprobantes/${id}/notas`)
        .send({ tipo: 'nota_credito', items: item(500) })
        .expect(201)
    ).body as { id: string };
    const notaC = (await agent.post(`/api/comprobantes/${nc}/emitir`).expect(200)).body as Detalle;
    expect(notaC).toMatchObject({ tipo: 'nota_credito', letra: factura.letra, numero: 1 });

    const { id: nd } = (
      await agent
        .post(`/api/comprobantes/${id}/notas`)
        .send({ tipo: 'nota_debito', items: item(200) })
        .expect(201)
    ).body as { id: string };
    const notaD = (await agent.post(`/api/comprobantes/${nd}/emitir`).expect(200)).body as Detalle;
    expect(notaD).toMatchObject({ tipo: 'nota_debito', numero: 1 });

    const conNotas = (await agent.get(`/api/comprobantes/${id}`).expect(200)).body as {
      notas: { tipo: string }[];
    };
    expect(conNotas.notas.map((n) => n.tipo)).toEqual(['nota_credito', 'nota_debito']);
    expect(
      (
        await agent
          .post(`/api/comprobantes/${nc}/notas`)
          .send({ tipo: 'nota_debito', items: item(1) })
      ).status,
    ).toBe(400);
  });

  it('dos notas de crédito a la vez no pasan el total, y una nota no cambia de moneda', async () => {
    const { agent } = await invitado('fac-notas-juntas');
    const id = await borradorManual(agent, 1000);
    await agent.post(`/api/comprobantes/${id}/emitir`).expect(200);
    // La factura es de $ 2.000 netos: entra una nota de $ 1.200, no dos.
    const items = [{ descripcion: 'Ajuste', cantidad: 1, precioUnitario: 1200 }];
    const notas: string[] = [];
    for (let i = 0; i < 2; i++) {
      const r = await agent
        .post(`/api/comprobantes/${id}/notas`)
        .send({ tipo: 'nota_credito', items })
        .expect(201);
      notas.push((r.body as { id: string }).id);
    }
    const actual = (await agent.get(`/api/comprobantes/${notas[0] ?? ''}`).expect(200)).body as {
      talonarioId: string;
      cliente: { id: string };
    };
    const enDolares = await agent.put(`/api/comprobantes/${notas[0] ?? ''}`).send({
      clienteId: actual.cliente.id,
      talonarioId: actual.talonarioId,
      moneda: 'USD',
      items,
    });
    expect(enDolares.status).toBe(400);
    const emitidas = await Promise.all(
      notas.map((n) => agent.post(`/api/comprobantes/${n}/emitir`)),
    );
    expect(emitidas.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it('facturar dos veces a la vez las mismas horas arma un solo borrador', async () => {
    const { agent } = await invitado('fac-doble');
    const facturable = (await agent.get('/api/facturable').expect(200)).body as Facturable[];
    const con = facturable.find((f) => f.horas.length > 0 || f.hitos.length > 0);
    expect(con).toBeDefined();
    const [talonario] = (await agent.get('/api/talonarios').expect(200)).body as { id: string }[];
    const pedido = {
      proyectoId: con?.proyecto.id,
      talonarioId: talonario?.id,
      horaIds: con?.horas.map((h) => h.id),
      hitoIds: con?.hitos.map((h) => h.id),
    };
    const r = await Promise.all([
      agent.post('/api/comprobantes/desde-proyecto').send(pedido),
      agent.post('/api/comprobantes/desde-proyecto').send(pedido),
    ]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
  });

  it('dos emisiones a la vez toman números distintos y seguidos', async () => {
    const { agent } = await invitado('fac-numeros');
    const ids = [
      await borradorManual(agent),
      await borradorManual(agent),
      await borradorManual(agent),
    ];
    const emitidos = await Promise.all(
      ids.map((i) => agent.post(`/api/comprobantes/${i}/emitir`).expect(200)),
    );
    const numeros = emitidos.map((r) => (r.body as Detalle).numero).sort();
    expect(numeros).toEqual([1, 2, 3]);
  });

  it('el talonario no repite punto de venta y el monotributista factura C', async () => {
    const { agent } = await invitado('fac-talonario');
    expect(
      (await agent.post('/api/talonarios').send({ puntoVenta: 1, descripcion: 'Otro' })).status,
    ).toBe(409);
    await agent
      .put('/api/empresa')
      .send({
        razonSocial: 'Mono SA',
        cuit: '20329642330',
        domicilio: 'Calle 1',
        condicionIva: 'monotributo',
      })
      .expect(204);
    const id = await borradorManual(agent, 1000);
    const c = (await agent.post(`/api/comprobantes/${id}/emitir`).expect(200)).body as Detalle;
    expect(c).toMatchObject({ letra: 'C', iva: 0, total: 2000 });
  });
});
