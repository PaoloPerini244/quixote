import { sesionSchema, type Aviso } from '@quixote/shared';
import argon2 from 'argon2';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccesoService } from '../src/acceso/servicio.js';
import { createDb, withTenant } from '../src/db/index.js';
import { createMigrator } from '../src/db/migrator.js';
import { createFacturacionService } from '../src/facturacion/servicio.js';
import { createApp } from '../src/http/app.js';
import { createBandejaMailer } from '../src/mail.js';
import { createBorradorHito } from '../src/motor/borrador-hito.js';
import { createQuixoteMotor, PLANTILLAS } from '../src/motor/index.js';
import { createProgramador } from '../src/motor/programador.js';
import { createNegocioService } from '../src/negocio/servicio.js';

// Solo contra un Postgres local (el servicio del CI): nunca contra Neon.
const url = process.env.TEST_DATABASE_URL;
if (!url || !/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  throw new Error('TEST_DATABASE_URL tiene que apuntar a un Postgres local');
}

const db = createDb(url, 6);
const PASSWORD = 'contraseña del dueño de prueba';
const corrida = `${String(Date.now())}-${String(Math.random()).slice(2, 8)}`;
let ipN = 0;
const nuevaIp = () => `10.${String(200 + Math.floor(Math.random() * 50))}.${String(ipN++ % 250)}.7`;
const mailer = createBandejaMailer();
const facturacion = createFacturacionService(db, mailer);
const motor = createQuixoteMotor(db, {
  mailer,
  borradorHito: createBorradorHito(db, facturacion),
});
// Viernes 25/12/2026 a las 18 h de Buenos Aires: el programador revisa «viernes sin horas».
const VIERNES = new Date('2026-12-25T21:00:00Z');
const programador = createProgramador(db, motor, () => VIERNES);

let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  expect((await createMigrator(db).migrateToLatest()).error).toBeUndefined();
  app = createApp({
    logger: pino({ level: 'silent' }),
    health: { pingDb: () => Promise.resolve(true), version: 'test' },
    negocio: createNegocioService(db),
    facturacion,
    reglas: { db, motor },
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
  return { agent, sesion, tenantId: sesion.cuenta.id, usuarioId: sesion.usuario.id };
}

/**
 * Lo que hace la cola en producción, a mano y solo para esta cuenta (la base es compartida con
 * otros tests): despachar sus eventos pendientes y correr sus ejecuciones hasta que no quede nada.
 */
async function procesar(tenantId: string): Promise<void> {
  for (let vuelta = 0; vuelta < 5; vuelta++) {
    const eventos = (await motor.eventosPendientes(1000)).filter((e) => e.orgId === tenantId);
    const vencidas = (await motor.ejecucionesVencidas(1000)).filter((x) => x.orgId === tenantId);
    if (!eventos.length && !vencidas.length) return;
    const ids = vencidas.map((x) => x.id);
    for (const e of eventos) ids.push(...(await motor.despachar(tenantId, e.id)));
    for (const id of ids) await motor.correr(tenantId, id);
  }
}

const avisosDe = (tenantId: string, usuarioId: string) =>
  withTenant(db, tenantId, (trx) =>
    trx
      .selectFrom('avisos')
      .select(['titulo', 'enlace'])
      .where('usuario_id', '=', usuarioId)
      .execute(),
  );

describe('motor de reglas en la cuenta de ejemplo', () => {
  it('la cuenta arranca con todas las plantillas activas y solo Dueño y Administración las ven', async () => {
    const { agent } = await invitado('motor-plantillas');
    const reglas = (await agent.get('/api/reglas').expect(200)).body as {
      nombre: string;
      estado: string;
    }[];
    expect(reglas).toHaveLength(PLANTILLAS.length);
    expect(reglas.every((r) => r.estado === 'activa')).toBe(true);

    await agent.put('/api/sesion/ver-como').send({ rol: 'miembro' }).expect(200);
    await agent.get('/api/reglas').expect(403);
    await agent.get('/api/avisos').expect(200);
  });

  it('los movimientos repetidos del banco quedan con el gasto sugerido', async () => {
    const { tenantId } = await invitado('motor-banco');
    await procesar(tenantId);
    const movs = await withTenant(db, tenantId, (trx) =>
      trx.selectFrom('movimientos').select(['descripcion', 'sugerencia']).execute(),
    );
    const de = (texto: string) => movs.find((m) => m.descripcion.includes(texto))?.sugerencia;
    // El proveedor sale del registro: «{cuenta}» → el nombre de la cuenta del banco.
    expect(de('COMISION')).toMatchObject({ descripcion: 'Comisión bancaria' });
    expect(de('COMISION')?.proveedor).not.toContain('{');
    expect(de('25413')).toMatchObject({ descripcion: 'Impuesto a los débitos y créditos' });
    expect(de('TRANSF RECIBIDA')).toBeNull();

    const ejecuciones = await withTenant(db, tenantId, (trx) =>
      trx.selectFrom('executions').select('status').execute(),
    );
    expect(ejecuciones.length).toBeGreaterThanOrEqual(2);
    expect(ejecuciones.filter((x) => x.status === 'fallida')).toEqual([]);
  });

  it('avisa el 80 % de consumo, el cronómetro olvidado, el viernes sin horas y las horas enviadas', async () => {
    const { agent, tenantId, usuarioId } = await invitado('motor-avisos');
    await procesar(tenantId);

    // Un proyecto propio (líder: el dueño) con 9 de 10 horas, y una persona nueva en él sin horas
    // en la semana y con el cronómetro prendido hace 11 h.
    const { proyectoId, personaId } = await withTenant(db, tenantId, async (trx) => {
      const cliente = await trx.selectFrom('clientes').select('id').executeTakeFirstOrThrow();
      const persona = await trx
        .insertInto('usuarios')
        .values({
          tenant_id: tenantId,
          nombre: 'Persona nueva',
          email: `nueva-${corrida}@prueba.com`,
          rol: 'miembro',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const p = await trx
        .insertInto('proyectos')
        .values({
          tenant_id: tenantId,
          cliente_id: cliente.id,
          nombre: 'Motor de prueba',
          tipo_facturacion: 'hitos',
          presupuesto_horas: 10,
          presupuesto_monto: null,
          tarifa_hora: 1000,
          presupuesto_id: null,
          lider_id: usuarioId,
          fecha_inicio: null,
          fecha_fin: null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('proyecto_miembros')
        .values({
          tenant_id: tenantId,
          proyecto_id: p.id,
          usuario_id: persona.id,
          tarifa_hora: null,
        })
        .execute();
      await trx
        .insertInto('horas')
        .values({
          tenant_id: tenantId,
          usuario_id: usuarioId,
          proyecto_id: p.id,
          tarea_id: null,
          fecha: '2026-11-02',
          minutos: 540,
          descripcion: 'Trabajo de prueba',
          aprobado_por: null,
          revisado_el: null,
          motivo_rechazo: null,
        })
        .execute();
      await trx
        .insertInto('cronometros')
        .values({
          tenant_id: tenantId,
          usuario_id: persona.id,
          proyecto_id: p.id,
          tarea_id: null,
          iniciado_el: new Date(VIERNES.getTime() - 11 * 3_600_000),
        })
        .execute();
      return { proyectoId: p.id, personaId: persona.id };
    });

    expect(await programador.revisarCuenta(tenantId)).toBeGreaterThanOrEqual(3);
    await procesar(tenantId);
    // Revisar de nuevo no repite nada (claves únicas por proyecto, semana y cronómetro).
    expect(await programador.revisarCuenta(tenantId)).toBe(0);

    const delLider = await avisosDe(tenantId, usuarioId);
    expect(delLider).toContainEqual({
      titulo: 'Motor de prueba llegó al 90 % del presupuesto',
      enlace: `/app/proyectos/${proyectoId}`,
    });
    const deLaPersona = (await avisosDe(tenantId, personaId)).map((a) => a.titulo);
    expect(deLaPersona).toEqual(
      expect.arrayContaining([
        'No cargaste horas esta semana',
        'Tu cronómetro lleva más de 10 h prendido',
      ]),
    );

    // Enviar horas: un solo aviso por persona, proyecto y día, aunque sean varios renglones.
    await withTenant(db, tenantId, (trx) =>
      trx
        .updateTable('horas')
        .set({ estado: 'enviada' })
        .where('proyecto_id', '=', proyectoId)
        .execute(),
    );
    await procesar(tenantId);
    const enviadas = (await avisosDe(tenantId, usuarioId)).filter(
      (a) => a.titulo === 'Hay horas para aprobar en Motor de prueba',
    );
    expect(enviadas).toHaveLength(1);

    // La campana: los avisos propios por la API, y marcarlos como leídos.
    const avisos = (await agent.get('/api/avisos').expect(200)).body as Aviso[];
    expect(avisos.some((a) => !a.leido)).toBe(true);
    await agent.post('/api/avisos/leidos').send({}).expect(204);
    const despues = (await agent.get('/api/avisos').expect(200)).body as Aviso[];
    expect(despues.every((a) => a.leido)).toBe(true);
  });

  it('un hito cumplido deja su borrador de factura (emitirlo lo confirma una persona)', async () => {
    const { tenantId } = await invitado('motor-hito');
    await procesar(tenantId);
    const hitoId = await withTenant(db, tenantId, async (trx) => {
      const p = await trx
        .selectFrom('proyectos')
        .select('id')
        .where('estado', '=', 'activo')
        .executeTakeFirstOrThrow();
      const h = await trx
        .insertInto('hitos')
        .values({
          tenant_id: tenantId,
          proyecto_id: p.id,
          nombre: 'Entrega motor',
          monto: 150000,
          fecha: null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx.updateTable('hitos').set({ estado: 'cumplido' }).where('id', '=', h.id).execute();
      return h.id;
    });
    await procesar(tenantId);
    const hito = await withTenant(db, tenantId, (trx) =>
      trx
        .selectFrom('hitos as h')
        .leftJoin('comprobantes as c', 'c.id', 'h.comprobante_id')
        .select(['h.comprobante_id', 'c.estado'])
        .where('h.id', '=', hitoId)
        .executeTakeFirstOrThrow(),
    );
    expect(hito.comprobante_id).not.toBeNull();
    expect(hito.estado).toBe('borrador');
  });

  it('las reglas, ejecuciones y avisos de una cuenta no se ven desde otra', async () => {
    const a = await invitado('motor-rls-a');
    const b = await invitado('motor-rls-b');
    await procesar(b.tenantId);
    const desdeA = await withTenant(db, a.tenantId, async (trx) => ({
      reglas: await trx
        .selectFrom('rules')
        .select('org_id')
        .where('org_id', '=', b.tenantId)
        .execute(),
      ejecuciones: await trx
        .selectFrom('executions')
        .select('org_id')
        .where('org_id', '=', b.tenantId)
        .execute(),
      avisos: await trx
        .selectFrom('avisos')
        .select('id')
        .where('tenant_id', '=', b.tenantId)
        .execute(),
    }));
    expect(desdeA).toEqual({ reglas: [], ejecuciones: [], avisos: [] });
  });
});
