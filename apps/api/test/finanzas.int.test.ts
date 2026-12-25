import {
  ROLES,
  puede,
  sesionSchema,
  type Candidato,
  type Cobro,
  type ConciliacionCuenta,
  type CuentaFondos,
  type FlujoFondos,
  type Gasto,
  type Rol,
} from '@quixote/shared';
import argon2 from 'argon2';
import { sql } from 'kysely';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccesoService } from '../src/acceso/servicio.js';
import { createCobranzasService } from '../src/cobranzas/servicio.js';
import { createDb, withTenant } from '../src/db/index.js';
import { createMigrator } from '../src/db/migrator.js';
import { createFacturacionService } from '../src/facturacion/servicio.js';
import { createFinanzasService } from '../src/finanzas/servicio.js';
import { createGastosService } from '../src/gastos/servicio.js';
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
const nuevaIp = () => `10.${String(150 + Math.floor(Math.random() * 50))}.${String(ipN++ % 250)}.9`;
const mailer = createBandejaMailer();
const cobranzas = createCobranzasService(db, mailer);

const TABLAS = ['cuentas_fondos', 'extractos', 'movimientos', 'conciliaciones'] as const;

let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  expect((await createMigrator(db).migrateToLatest()).error).toBeUndefined();
  app = createApp({
    logger: pino({ level: 'silent' }),
    health: { pingDb: () => Promise.resolve(true), version: 'test' },
    negocio: createNegocioService(db),
    facturacion: createFacturacionService(db, mailer),
    cobranzas: { cobranzas, gastos: createGastosService(db, null) },
    finanzas: createFinanzasService(db, null, cobranzas),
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

const cuentas = async (agent: request.Agent) =>
  (await agent.get('/api/finanzas/cuentas').expect(200)).body as CuentaFondos[];
const banco = async (agent: request.Agent) => {
  const c = (await cuentas(agent)).find((x) => x.tipo === 'banco');
  if (!c) throw new Error('No está el banco de la semilla');
  return c;
};
const conciliacion = async (agent: request.Agent, cuentaId: string) =>
  (await agent.get(`/api/finanzas/cuentas/${cuentaId}/conciliacion`).expect(200))
    .body as ConciliacionCuenta;
const mov = (c: ConciliacionCuenta, texto: string) => {
  const m = c.movimientos.find((x) => x.descripcion.includes(texto));
  if (!m) throw new Error(`No está el movimiento ${texto}`);
  return m;
};
const subirExtracto = (
  agent: request.Agent,
  cuentaId: string,
  texto: string,
  nombre = 'extracto.csv',
) =>
  agent
    .post(`/api/finanzas/cuentas/${cuentaId}/extractos`)
    .set('Content-Type', 'text/csv')
    .set('X-Nombre-Archivo', encodeURIComponent(nombre))
    .send(Buffer.from(texto, 'utf8'));

describe('aislamiento entre cuentas (RLS) en las tablas de finanzas', () => {
  it('ninguna tabla deja leer filas de otra cuenta ni nada sin cuenta', async () => {
    const a = await invitado('fin-rls-a');
    const b = await invitado('fin-rls-b');
    const bancoB = await banco(b.agent);
    await subirExtracto(
      b.agent,
      bancoB.id,
      'Fecha;Concepto;Importe\n01/12/2026;Prueba RLS;100',
    ).expect(201);
    for (const tabla of TABLAS) {
      const deB = await withTenant(db, a.sesion.cuenta.id, (trx) =>
        trx
          .selectFrom(tabla)
          .select('tenant_id')
          .where('tenant_id', '=', b.sesion.cuenta.id)
          .execute(),
      );
      expect(deB, tabla).toHaveLength(0);
      const propias = await withTenant(db, b.sesion.cuenta.id, (trx) =>
        trx.selectFrom(tabla).select('tenant_id').execute(),
      );
      expect(propias.length, tabla).toBeGreaterThan(0);
      const sinCuenta = await db.transaction().execute(async (trx) => {
        await sql`set local role quixote_app`.execute(trx);
        return trx.selectFrom(tabla).select('tenant_id').execute();
      });
      expect(sinCuenta, tabla).toHaveLength(0);
    }
  });

  it('no se ve, importa ni concilia nada de otra cuenta', async () => {
    const a = await invitado('fin-fk-a');
    const b = await invitado('fin-fk-b');
    const bancoA = await banco(a.agent);
    const bancoB = await banco(b.agent);
    expect((await a.agent.get(`/api/finanzas/cuentas/${bancoB.id}/conciliacion`)).status).toBe(404);
    expect(
      (await subirExtracto(a.agent, bancoB.id, 'Fecha;Concepto;Importe\n01/12/2026;X;1')).status,
    ).toBe(404);
    const movA = mov(await conciliacion(a.agent, bancoA.id), 'DEPOSITO CHEQUE');
    const [cobroB] = (await b.agent.get('/api/cobros').expect(200)).body as Cobro[];
    const ajena = await a.agent
      .post('/api/finanzas/conciliar')
      .send({ parejas: [{ movimientoId: movA.id, cobros: [cobroB?.id] }] });
    expect(ajena.status).toBe(400);
    const movB = mov(await conciliacion(b.agent, bancoB.id), 'DEPOSITO CHEQUE');
    expect(
      (
        await a.agent
          .post(`/api/finanzas/movimientos/${movB.id}/explicar`)
          .send({ concepto: 'otro' })
      ).status,
    ).toBe(404);
  });
});

describe('permisos por rol en finanzas', () => {
  it('solo dueño, administración y finanzas entran; el resto, 403', async () => {
    const { agent } = await invitado('fin-roles');
    for (const rol of ROLES) {
      await verComo(agent, rol === 'duenio' ? null : rol);
      const ver = puede(rol, 'finanzas', 'ver') ? 200 : 403;
      expect((await agent.get('/api/finanzas/cuentas')).status, `${rol} cuentas`).toBe(ver);
      expect((await agent.get('/api/finanzas/flujo')).status, `${rol} flujo`).toBe(ver);
      const alta = await agent.post('/api/finanzas/cuentas').send({
        nombre: `Caja de ${rol}`,
        tipo: 'caja',
        fechaSaldo: '2026-12-01',
      });
      expect(alta.status, `${rol} alta`).toBe(puede(rol, 'finanzas', 'editar') ? 201 : 403);
    }
  });
});

describe('P6 · conciliación bancaria', () => {
  it('sugiere el pareo exacto, concilia, explica, crea gastos y desconcilia', async () => {
    const { agent } = await invitado('fin-p6');
    const b = await banco(agent);
    let c = await conciliacion(agent, b.id);
    // La semilla: el cobro de Panadería ya conciliado; cheque y Librería con pareja exacta.
    expect(c.resumen).toMatchObject({ total: 6, conciliados: 1, pendientes: 5, automaticos: 100 });
    expect(mov(c, 'PANADERIA').parejas[0]).toMatchObject({ tipo: 'cobro', importe: 181500 });
    const cheque = mov(c, 'DEPOSITO CHEQUE');
    const libreria = mov(c, 'LIBRERIA SUR');
    expect(cheque.sugerencia).toMatchObject({ tipo: 'cobro', importe: 230000 });
    expect(libreria.sugerencia).toMatchObject({ tipo: 'gasto', importe: -50820 });
    expect(mov(c, 'COMISION').sugerencia).toBeNull();

    // Una pareja que no suma el importe del movimiento no se acepta.
    const mal = await agent.post('/api/finanzas/conciliar').send({
      parejas: [{ movimientoId: mov(c, 'VARIOS').id, cobros: [cheque.sugerencia?.id] }],
    });
    expect(mal.status).toBe(400);
    expect((mal.body as { error: { message: string } }).error.message).toMatch(/suman/);

    // Confirmar las sugerencias exactas en lote.
    const ok = await agent.post('/api/finanzas/conciliar').send({
      parejas: [cheque, libreria].map((m) => ({
        movimientoId: m.id,
        cobros: m.sugerencia?.tipo === 'cobro' ? [m.sugerencia.id] : [],
        gastos: m.sugerencia?.tipo === 'cobro' ? [] : [m.sugerencia?.id],
        automatico: true,
      })),
    });
    expect(ok.status).toBe(200);
    // No se concilia dos veces el mismo movimiento.
    expect(
      (
        await agent.post('/api/finanzas/conciliar').send({
          parejas: [{ movimientoId: cheque.id, cobros: [cheque.sugerencia?.id] }],
        })
      ).status,
    ).toBe(409);
    // Un recibo conciliado no se anula.
    expect((await agent.post(`/api/cobros/${cheque.sugerencia?.id ?? ''}/anular`)).status).toBe(
      409,
    );

    c = await conciliacion(agent, b.id);
    await agent
      .post(`/api/finanzas/movimientos/${mov(c, 'IMP LEY').id}/explicar`)
      .send({ concepto: 'impuesto', nota: 'Impuesto a los débitos y créditos' })
      .expect(204);
    const gasto = await agent
      .post(`/api/finanzas/movimientos/${mov(c, 'COMISION').id}/gasto`)
      .send({
        proveedor: 'Banco Galicia',
        descripcion: 'Comisión de mantenimiento',
        categoria: 'servicios',
      })
      .expect(201);
    const gastos = (await agent.get('/api/gastos').expect(200)).body as Gasto[];
    expect(gastos.find((g) => g.id === (gasto.body as { gastoId: string }).gastoId)).toMatchObject({
      total: 1850.5,
      estado: 'aprobado',
    });
    // Un crédito no se convierte en gasto.
    expect(
      (
        await agent
          .post(`/api/finanzas/movimientos/${mov(c, 'VARIOS').id}/gasto`)
          .send({ proveedor: 'X', descripcion: 'No va', categoria: 'otros' })
      ).status,
    ).toBe(400);

    c = await conciliacion(agent, b.id);
    expect(c.resumen).toMatchObject({
      conciliados: 4,
      explicados: 1,
      pendientes: 1,
      automaticos: 75,
    });

    // Desconciliar deja libre la pareja para otro movimiento.
    await agent.post(`/api/finanzas/movimientos/${cheque.id}/desconciliar`).expect(204);
    c = await conciliacion(agent, b.id);
    expect(mov(c, 'DEPOSITO CHEQUE')).toMatchObject({ estado: 'pendiente', parejas: [] });
    expect(mov(c, 'DEPOSITO CHEQUE').sugerencia?.id).toBe(cheque.sugerencia?.id);
    const candidatos = (
      await agent.get(`/api/finanzas/movimientos/${cheque.id}/candidatos`).expect(200)
    ).body as Candidato[];
    expect(candidatos[0]?.id).toBe(cheque.sugerencia?.id);
    expect(candidatos.every((x) => x.importe > 0)).toBe(true);
  });

  it('importa CSV y OFX sin duplicar, con movimientos a mano y el saldo al día', async () => {
    const { agent } = await invitado('fin-extractos');
    const b = await banco(agent);
    const csv =
      'Fecha;Concepto;Débito;Crédito\n01/12/2026;TRANSF A;;1.000,00\n02/12/2026;COMISION;150,50;\n';
    const r1 = await subirExtracto(agent, b.id, csv).expect(201);
    expect(r1.body).toMatchObject({ nuevos: 2, repetidos: 0 });
    const r2 = await subirExtracto(agent, b.id, csv).expect(201);
    expect(r2.body).toMatchObject({ nuevos: 0, repetidos: 2 });
    const ofx =
      '<OFX><STMTTRN><DTPOSTED>20261203<TRNAMT>-99.90<FITID>Z9<NAME>DEBITO AUTOMATICO</STMTTRN></OFX>';
    expect((await subirExtracto(agent, b.id, ofx, 'banco.ofx').expect(201)).body).toMatchObject({
      nuevos: 1,
    });
    expect((await subirExtracto(agent, b.id, 'hola')).status).toBe(400);
    expect((await subirExtracto(agent, b.id, '\u0000binario')).status).toBe(400);

    const c = await conciliacion(agent, b.id);
    expect(c.extractos.map((e) => e.formato)).toEqual(['ofx', 'csv', 'csv']);
    // Semilla: 1.250.000 + 181.500 − 1.850,50 + 230.000 − 50.820 − 2.400 + 95.000 = 1.701.429,50.
    expect(c.cuenta.saldo).toBe(1701429.5 + 1000 - 150.5 - 99.9);

    const caja = (await cuentas(agent)).find((x) => x.tipo === 'caja');
    await agent
      .post(`/api/finanzas/cuentas/${caja?.id ?? ''}/movimientos`)
      .send({ fecha: '2026-12-01', descripcion: 'Retiro para viáticos', importe: -1000 })
      .expect(201);
    const cajaDespues = (await cuentas(agent)).find((x) => x.tipo === 'caja');
    expect(cajaDespues?.saldo).toBe(50000 - 6400 - 1000);
    const pendiente = mov(await conciliacion(agent, caja?.id ?? ''), 'viáticos');
    await agent.delete(`/api/finanzas/movimientos/${pendiente.id}`).expect(204);

    // Nombre repetido y cambio de moneda con movimientos: no.
    const datos = { nombre: b.nombre, tipo: 'banco', fechaSaldo: b.fechaSaldo };
    expect((await agent.post('/api/finanzas/cuentas').send(datos)).status).toBe(409);
    expect(
      (await agent.put(`/api/finanzas/cuentas/${b.id}`).send({ ...datos, moneda: 'USD' })).status,
    ).toBe(400);
  });

  it('flujo de fondos: saldo, meses y proyección con lo por cobrar y los reintegros', async () => {
    const { agent } = await invitado('fin-flujo');
    const f = (await agent.get('/api/finanzas/flujo').expect(200)).body as FlujoFondos;
    expect(f.saldo).toBe(1701429.5 + 43600);
    expect(f.semanas).toHaveLength(8);
    // Por cobrar de la semilla: 242.000 + 217.800 vencidos y 302.500 a vencer; reintegro 12.000.
    expect(f.vencido).toBe(459800);
    expect(f.semanas[0]?.pagos).toBe(12000);
    expect(f.semanas.reduce((s, x) => s + x.cobros, 0)).toBeLessThanOrEqual(459800 + 302500);
    expect(f.meses.reduce((s, m) => s + m.ingresos, 0)).toBe(181500 + 230000 + 95000);
  });
});
