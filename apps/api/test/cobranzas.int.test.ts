import {
  ROLES,
  puede,
  sesionSchema,
  type Cobro,
  type CuentaCorriente,
  type Facturable,
  type Gasto,
  type ResumenCobranzas,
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

const TABLAS = [
  'contadores',
  'archivos',
  'cobros',
  'imputaciones',
  'recordatorios',
  'gastos',
] as const;

// Un PNG mínimo (la API mira la firma, no el Content-Type).
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082',
  'hex',
);

let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  expect((await createMigrator(db).migrateToLatest()).error).toBeUndefined();
  app = createApp({
    logger: pino({ level: 'silent' }),
    health: { pingDb: () => Promise.resolve(true), version: 'test' },
    negocio: createNegocioService(db),
    facturacion: createFacturacionService(db, mailer),
    cobranzas: { cobranzas, gastos: createGastosService(db, null) },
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

const resumen = async (agent: request.Agent) =>
  (await agent.get('/api/cobranzas').expect(200)).body as ResumenCobranzas;
const deuda = (r: ResumenCobranzas, prefijo: string) =>
  r.clientes.find((c) => c.cliente.nombre.startsWith(prefijo));
const cuenta = async (agent: request.Agent, clienteId: string) =>
  (await agent.get(`/api/cobranzas/clientes/${clienteId}`).expect(200)).body as CuentaCorriente;
const gastos = async (agent: request.Agent) =>
  (await agent.get('/api/gastos').expect(200)).body as Gasto[];
const subir = (agent: request.Agent, contenido: Buffer, nombre = 'ticket.png') =>
  agent
    .post('/api/archivos')
    .set('Content-Type', 'image/png')
    .set('X-Nombre-Archivo', encodeURIComponent(nombre))
    .send(contenido);

describe('aislamiento entre cuentas (RLS) en las tablas de cobranzas y gastos', () => {
  it('ninguna tabla deja leer filas de otra cuenta ni nada sin cuenta', async () => {
    const a = await invitado('cob-rls-a');
    const b = await invitado('cob-rls-b');
    // Además de la semilla (recibos, imputaciones, contador y gastos): un archivo y un recordatorio.
    await subir(b.agent, PNG).expect(201);
    const logistica = deuda(await resumen(b.agent), 'Logística');
    const [pendiente] = (await cuenta(b.agent, logistica?.cliente.id ?? '')).pendientes;
    await b.agent
      .post(`/api/cobranzas/comprobantes/${pendiente?.id ?? ''}/recordatorio`)
      .expect(200);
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

  it('no se cobra, imputa, asigna ni adjunta nada de otra cuenta', async () => {
    const a = await invitado('cob-fk-a');
    const b = await invitado('cob-fk-b');
    const rA = await resumen(a.agent);
    const rB = await resumen(b.agent);
    const clienteA = deuda(rA, 'Clínica')?.cliente.id ?? '';
    const clienteB = deuda(rB, 'Clínica')?.cliente.id ?? '';
    const [facturaB] = (await cuenta(b.agent, clienteB)).pendientes;
    const base = { fecha: '2026-12-01', medio: 'efectivo', importe: 10 };
    expect((await a.agent.post('/api/cobros').send({ ...base, clienteId: clienteB })).status).toBe(
      400,
    );
    const imputandoAjena = await a.agent.post('/api/cobros').send({
      ...base,
      clienteId: clienteA,
      imputaciones: [{ comprobanteId: facturaB?.id, importe: 10 }],
    });
    expect(imputandoAjena.status).toBe(400);
    expect((await a.agent.get(`/api/cobranzas/clientes/${clienteB}`)).status).toBe(404);
    const [reciboB] = (await b.agent.get('/api/cobros').expect(200)).body as Cobro[];
    expect((await a.agent.post(`/api/cobros/${reciboB?.id ?? ''}/anular`)).status).toBe(404);

    const { id: archivoB } = (await subir(b.agent, PNG).expect(201)).body as { id: string };
    expect((await a.agent.get(`/api/archivos/${archivoB}`)).status).toBe(404);
    const [proyectoB] = (await b.agent.get('/api/proyectos').expect(200)).body as { id: string }[];
    const gasto = {
      fecha: '2026-12-01',
      proveedor: 'Intruso SA',
      descripcion: 'No debería entrar',
      categoria: 'otros',
      neto: 100,
    };
    expect(
      (await a.agent.post('/api/gastos').send({ ...gasto, proyectoId: proyectoB?.id })).status,
    ).toBe(400);
    expect((await a.agent.post('/api/gastos').send({ ...gasto, archivoId: archivoB })).status).toBe(
      400,
    );
    const [gastoB] = await gastos(b.agent);
    expect(
      (await a.agent.post(`/api/gastos/${gastoB?.id ?? ''}/revision`).send({ aprobar: true }))
        .status,
    ).toBe(404);
  });
});

describe('permisos por rol en cobranzas y gastos', () => {
  it('cada rol ve, registra o no entra según su permiso', async () => {
    const { agent } = await invitado('cob-roles');
    const clienteId = deuda(await resumen(agent), 'Clínica')?.cliente.id ?? '';
    for (const rol of ROLES) {
      await verComo(agent, rol === 'duenio' ? null : rol);
      const ver = (modulo: 'cobranzas' | 'gastos') => (puede(rol, modulo, 'ver') ? 200 : 403);
      expect((await agent.get('/api/cobranzas')).status, `${rol} cobranzas`).toBe(ver('cobranzas'));
      expect((await agent.get('/api/cobros')).status, `${rol} cobros`).toBe(ver('cobranzas'));
      expect((await agent.get('/api/gastos')).status, `${rol} gastos`).toBe(ver('gastos'));
      const cobro = await agent
        .post('/api/cobros')
        .send({ clienteId, fecha: '2026-12-01', medio: 'efectivo', importe: 1 });
      expect(cobro.status, `${rol} cobro`).toBe(puede(rol, 'cobranzas', 'editar') ? 201 : 403);
      const gasto = await agent.post('/api/gastos').send({
        fecha: '2026-12-01',
        proveedor: `Proveedor de ${rol}`,
        descripcion: 'Gasto de prueba',
        categoria: 'otros',
        neto: 10,
      });
      expect(gasto.status, `${rol} gasto`).toBe(puede(rol, 'gastos', 'editar') ? 201 : 403);
      expect((await subir(agent, PNG)).status, `${rol} archivo`).toBe(
        puede(rol, 'gastos', 'editar') ? 201 : 403,
      );
    }
  });
});

describe('P4 · cobranzas', () => {
  it('cuenta corriente, cobro con retenciones imputado, tope del saldo y anulación', async () => {
    const { agent } = await invitado('cob-p4');
    const r = await resumen(agent);
    // La semilla: Logística debe la mitad vencida, Clínica todo vencido, Panadería a vencer.
    expect(deuda(r, 'Logística')).toMatchObject({ saldo: 242000, vencido: 242000 });
    expect(deuda(r, 'Clínica')).toMatchObject({ saldo: 217800, vencido: 217800 });
    expect(deuda(r, 'Panadería')).toMatchObject({ saldo: 302500, vencido: 0 });
    expect(r.diasPromedioCobro).toBe(25);
    expect(r.tramos['31-60']).toBe(217800);

    const clinica = deuda(r, 'Clínica')?.cliente.id ?? '';
    const [factura] = (await cuenta(agent, clinica)).pendientes;
    const pasado = await agent.post('/api/cobros').send({
      clienteId: clinica,
      fecha: '2026-12-01',
      medio: 'transferencia',
      importe: 300000,
      imputaciones: [{ comprobanteId: factura?.id, importe: 217800.01 }],
    });
    expect(pasado.status).toBe(400);

    const { id } = (
      await agent
        .post('/api/cobros')
        .send({
          clienteId: clinica,
          fecha: '2026-12-01',
          medio: 'transferencia',
          importe: 210000,
          retenciones: 7800,
          imputaciones: [{ comprobanteId: factura?.id, importe: 217800 }],
        })
        .expect(201)
    ).body as { id: string };
    const cc = await cuenta(agent, clinica);
    expect(cc.saldo).toBe(0);
    expect(cc.pendientes).toHaveLength(0);
    expect(cc.movimientos.at(-1)).toMatchObject({ tipo: 'recibo', haber: 217800, saldo: 0 });
    const recibos = (await agent.get('/api/cobros').expect(200)).body as Cobro[];
    expect(recibos[0]).toMatchObject({ id, numero: 3, imputado: 217800 });

    await agent.post(`/api/cobros/${id}/anular`).expect(204);
    expect((await cuenta(agent, clinica)).saldo).toBe(217800);
    expect((await agent.post(`/api/cobros/${id}/anular`)).status).toBe(404);

    // Un cobro sin imputar queda a cuenta.
    await agent
      .post('/api/cobros')
      .send({ clienteId: clinica, fecha: '2026-12-02', medio: 'efectivo', importe: 5000 })
      .expect(201);
    expect((await cuenta(agent, clinica)).aCuenta).toBe(5000);
  });

  it('recordatorio a mano según el atraso y automáticos solo de facturas enviadas', async () => {
    const { agent, sesion, email } = await invitado('cob-record');
    const logistica = deuda(await resumen(agent), 'Logística')?.cliente.id ?? '';
    const [vencida] = (await cuenta(agent, logistica)).pendientes;
    const r1 = await agent
      .post(`/api/cobranzas/comprobantes/${vencida?.id ?? ''}/recordatorio`)
      .expect(200);
    expect(r1.body).toMatchObject({ etapa: 'atraso_15', enviadoA: email });
    expect(mailer.bandeja.some((m) => m.to === email && m.subject.startsWith('Recordatorio'))).toBe(
      true,
    );
    expect(
      (await agent.post(`/api/cobranzas/comprobantes/${vencida?.id ?? ''}/recordatorio`)).status,
    ).toBe(409);

    // Las facturas de la semilla no se mandaron por mail: el proceso automático no las toca.
    expect(await cobranzas.recordatoriosAutomaticos(sesion.cuenta.id)).toBe(0);

    // Una factura emitida y enviada hace 33 días (3 de atraso) recibe «al vencer», una sola vez.
    const [talonario] = (await agent.get('/api/talonarios').expect(200)).body as { id: string }[];
    const { id } = (
      await agent
        .post('/api/comprobantes')
        .send({
          clienteId: logistica,
          talonarioId: talonario?.id,
          items: [{ descripcion: 'Soporte', cantidad: 1, precioUnitario: 1000 }],
        })
        .expect(201)
    ).body as { id: string };
    await agent.post(`/api/comprobantes/${id}/emitir`).expect(200);
    await agent.post(`/api/comprobantes/${id}/enviar`).expect(200);
    // Fuera de una cuenta (como superusuario del Postgres de prueba) el trigger deja mover la fecha.
    await db
      .updateTable('comprobantes')
      .set({ fecha: sql<string>`current_date - 33` })
      .where('id', '=', id)
      .execute();
    expect(await cobranzas.recordatoriosAutomaticos(sesion.cuenta.id)).toBe(1);
    expect(await cobranzas.recordatoriosAutomaticos(sesion.cuenta.id)).toBe(0);
    const etapas = (await cuenta(agent, logistica)).pendientes.find(
      (p) => p.id === id,
    )?.recordatorios;
    expect(etapas?.map((e) => e.etapa)).toEqual(['vencimiento']);
  });
});

describe('P4 · moneda y saldos a favor', () => {
  /** Factura emitida y mandada, de un ítem, a un cliente. */
  async function facturar(agent: request.Agent, clienteId: string, moneda: 'ARS' | 'USD') {
    const [talonario] = (await agent.get('/api/talonarios').expect(200)).body as { id: string }[];
    const { id } = (
      await agent
        .post('/api/comprobantes')
        .send({
          clienteId,
          talonarioId: talonario?.id,
          moneda,
          items: [{ descripcion: 'Soporte', cantidad: 1, precioUnitario: 1000 }],
        })
        .expect(201)
    ).body as { id: string };
    const { total } = (await agent.post(`/api/comprobantes/${id}/emitir`).expect(200)).body as {
      total: number;
    };
    await agent.post(`/api/comprobantes/${id}/enviar`).expect(200);
    return { id, total };
  }

  it('lo facturado en dólares no se suma con los pesos ni se cobra en pesos', async () => {
    const { agent } = await invitado('cob-usd');
    const antes = await resumen(agent);
    const clienteId = deuda(antes, 'Clínica')?.cliente.id ?? '';
    const { id, total } = await facturar(agent, clienteId, 'USD');
    const despues = await resumen(agent);
    expect(despues).toMatchObject({
      saldo: antes.saldo,
      facturado: antes.facturado,
      saldoUsd: total,
    });
    expect(await cuenta(agent, clienteId)).toMatchObject({ saldo: 217800, saldoUsd: total });
    const cobro = await agent.post('/api/cobros').send({
      clienteId,
      fecha: '2026-12-01',
      medio: 'transferencia',
      importe: total,
      imputaciones: [{ comprobanteId: id, importe: total }],
    });
    // Sin tipo de cambio no se sabe cuántos dólares son.
    expect(cobro.status).toBe(400);
  });

  it('una factura en dólares se cobra en pesos, con el tipo de cambio, y en dólares', async () => {
    const { agent } = await invitado('cob-usd-pago');
    const clienteId = deuda(await resumen(agent), 'Clínica')?.cliente.id ?? '';
    const { id, total } = await facturar(agent, clienteId, 'USD');
    const antes = await cuenta(agent, clienteId);
    const cobrar = (datos: object) =>
      agent
        .post('/api/cobros')
        .send({ clienteId, fecha: '2026-12-01', medio: 'transferencia', ...datos });

    // 145.000 pesos a 1.450 saldan 100 dólares; los 5.000 de más quedan a cuenta, en pesos.
    await cobrar({
      importe: 150_000,
      tipoCambio: 1450,
      imputaciones: [{ comprobanteId: id, importe: 145_000 }],
    }).expect(201);
    const conPesos = await cuenta(agent, clienteId);
    expect(conPesos).toMatchObject({
      saldo: antes.saldo,
      saldoUsd: total - 100,
      aCuenta: antes.aCuenta + 5000,
      aCuentaUsd: 0,
    });
    expect(conPesos.movimientosUsd.at(-1)).toMatchObject({ saldo: total - 100 });

    // Más dólares que el saldo no, y dólares a una factura en pesos tampoco.
    const resto = total - 100;
    expect(
      (
        await cobrar({
          moneda: 'USD',
          importe: total,
          imputaciones: [{ comprobanteId: id, importe: total }],
        })
      ).status,
    ).toBe(400);
    const enPesos = antes.pendientes.find((p) => p.moneda === 'ARS');
    expect(
      (
        await cobrar({
          moneda: 'USD',
          importe: 1,
          imputaciones: [{ comprobanteId: enPesos?.id, importe: 1 }],
        })
      ).status,
    ).toBe(400);

    await cobrar({
      moneda: 'USD',
      importe: resto + 10,
      imputaciones: [{ comprobanteId: id, importe: resto }],
    }).expect(201);
    expect(await cuenta(agent, clienteId)).toMatchObject({
      saldoUsd: 0,
      aCuenta: antes.aCuenta + 5000,
      aCuentaUsd: 10,
    });
    const recibos = (await agent.get('/api/cobros').expect(200)).body as Cobro[];
    expect(recibos[0]).toMatchObject({ moneda: 'USD', tipoCambio: null, imputado: resto });
    expect(recibos[1]).toMatchObject({
      moneda: 'ARS',
      tipoCambio: 1450,
      imputado: 145_000,
      imputaciones: [{ moneda: 'USD', importe: 100 }],
    });
  });

  it('una nota de crédito sobre una factura ya cobrada queda a favor del cliente', async () => {
    const { agent } = await invitado('cob-a-favor');
    const clienteId = deuda(await resumen(agent), 'Clínica')?.cliente.id ?? '';
    const { id, total } = await facturar(agent, clienteId, 'ARS');
    await agent
      .post('/api/cobros')
      .send({
        clienteId,
        fecha: '2026-12-01',
        medio: 'transferencia',
        importe: total,
        imputaciones: [{ comprobanteId: id, importe: total }],
      })
      .expect(201);
    const { id: nc } = (
      await agent
        .post(`/api/comprobantes/${id}/notas`)
        .send({
          tipo: 'nota_credito',
          items: [{ descripcion: 'Devolución', cantidad: 1, precioUnitario: 1000 }],
        })
        .expect(201)
    ).body as { id: string };
    await agent.post(`/api/comprobantes/${nc}/emitir`).expect(200);
    expect((await cuenta(agent, clienteId)).aCuenta).toBe(total);
  });

  it('si un mail falla, los demás recordatorios salen una sola vez y ese se reintenta', async () => {
    const { agent, sesion } = await invitado('cob-mail-falla');
    const clienteId = deuda(await resumen(agent), 'Clínica')?.cliente.id ?? '';
    const ids = [
      (await facturar(agent, clienteId, 'ARS')).id,
      (await facturar(agent, clienteId, 'ARS')).id,
    ];
    await db
      .updateTable('comprobantes')
      .set({ fecha: sql<string>`current_date - 33` })
      .where('id', 'in', ids)
      .execute();
    let intentos = 0;
    const conFalla = createCobranzasService(db, {
      enviar: () => (++intentos === 1 ? Promise.reject(new Error('caído')) : Promise.resolve()),
    });
    expect(await conFalla.recordatoriosAutomaticos(sesion.cuenta.id)).toBe(1);
    expect(await conFalla.recordatoriosAutomaticos(sesion.cuenta.id)).toBe(1);
    expect(await conFalla.recordatoriosAutomaticos(sesion.cuenta.id)).toBe(0);
    expect(intentos).toBe(3);
  });
});

describe('P5 · gastos y reintegros', () => {
  it('cada gasto se re-factura como se eligió: con IVA o por cuenta del cliente', async () => {
    const { agent } = await invitado('gas-iva');
    const [proyecto] = (await agent.get('/api/proyectos').expect(200)).body as { id: string }[];
    const [talonario] = (await agent.get('/api/talonarios').expect(200)).body as { id: string }[];
    for (const [proveedor, refacturarComo] of [
      ['Prueba Servicio', undefined],
      ['Prueba Cuenta', 'cuenta_cliente'],
    ] as const) {
      const g = (
        await agent
          .post('/api/gastos')
          .send({
            fecha: '2026-12-01',
            proveedor,
            descripcion: 'Pasajes',
            categoria: 'viajes',
            neto: 1000,
            iva: 210,
            proyectoId: proyecto?.id,
            refacturable: true,
            ...(refacturarComo && { refacturarComo }),
          })
          .expect(201)
      ).body as Gasto;
      if (g.estado === 'pendiente') {
        await agent.post(`/api/gastos/${g.id}/revision`).send({ aprobar: true }).expect(200);
      }
    }
    const { id } = (
      await agent
        .post('/api/comprobantes/desde-proyecto')
        .send({ talonarioId: talonario?.id, proyectoId: proyecto?.id })
        .expect(201)
    ).body as { id: string };
    const { items } = (await agent.get(`/api/comprobantes/${id}`).expect(200)).body as {
      items: { descripcion: string; precioUnitario: number; alicuotaIva: number }[];
    };
    const de = (n: string) => items.find((i) => i.descripcion.includes(n));
    expect(de('Prueba Servicio')).toMatchObject({ precioUnitario: 1000, alicuotaIva: 21 });
    expect(de('Prueba Cuenta')).toMatchObject({ precioUnitario: 1210, alicuotaIva: 0 });
  });

  it('un gasto en dólares no entra en la factura en pesos, y nadie adjunta archivos ajenos', async () => {
    const { agent } = await invitado('gas-usd');
    const [proyecto] = (await agent.get('/api/proyectos').expect(200)).body as { id: string }[];
    const gasto = {
      fecha: '2026-12-01',
      proveedor: 'Nube Inc',
      descripcion: 'Servidores',
      categoria: 'software',
      moneda: 'USD',
      neto: 100,
    };
    const { id } = (
      await agent
        .post('/api/gastos')
        .send({ ...gasto, proyectoId: proyecto?.id, refacturable: true })
        .expect(201)
    ).body as Gasto;
    const facturable = (await agent.get('/api/facturable').expect(200)).body as Facturable[];
    expect(facturable.some((f) => f.gastos.some((g) => g.id === id))).toBe(false);

    const { id: archivoId } = (await subir(agent, PNG).expect(201)).body as { id: string };
    await verComo(agent, 'miembro');
    expect((await agent.post('/api/gastos').send({ ...gasto, archivoId })).status).toBe(400);
  });

  it('cada uno ve lo suyo; el líder aprueba y el gasto re-facturable va a la factura', async () => {
    const { agent } = await invitado('gas-p5');
    const todos = await gastos(agent);
    expect(todos).toHaveLength(4);

    await verComo(agent, 'miembro');
    const delMiembro = await gastos(agent);
    expect(delMiembro.every((g) => g.usuario.id === delMiembro[0]?.usuario.id)).toBe(true);
    expect(delMiembro).toHaveLength(2);
    const taxi = delMiembro.find((g) => g.proveedor === 'Radio Taxi Plaza');
    expect(taxi).toMatchObject({ estado: 'pendiente', refacturable: true });
    expect(
      (await agent.post(`/api/gastos/${taxi?.id ?? ''}/revision`).send({ aprobar: true })).status,
    ).toBe(403);

    // Comprobante en la base (sin Neon Storage): se sube, se adjunta y se ve.
    expect((await subir(agent, Buffer.from('no soy una imagen'))).status).toBe(400);
    const archivo = (await subir(agent, PNG).expect(201)).body as { id: string };
    const nuevo = (
      await agent
        .post('/api/gastos')
        .send({
          fecha: '2026-12-01',
          proveedor: 'Kiosco Uno',
          descripcion: 'Agua para la reunión',
          categoria: 'comidas',
          neto: 1500,
          pagadoPor: 'empleado',
          archivoId: archivo.id,
        })
        .expect(201)
    ).body as Gasto;
    expect(nuevo).toMatchObject({ estado: 'pendiente', reintegro: 'no_corresponde' });
    const ver = await agent.get(`/api/archivos/${archivo.id}`).expect(200);
    expect(ver.headers['content-type']).toContain('image/png');

    await verComo(agent, 'lider');
    const delLider = await gastos(agent);
    expect(delLider.some((g) => g.id === taxi?.id)).toBe(true);
    expect(delLider.some((g) => g.proveedor === 'Librería Sur')).toBe(false);
    const aprobado = (
      await agent
        .post(`/api/gastos/${taxi?.id ?? ''}/revision`)
        .send({ aprobar: true })
        .expect(200)
    ).body as Gasto;
    expect(aprobado).toMatchObject({ estado: 'aprobado', reintegro: 'pendiente' });
    // El gasto suelto (sin proyecto) del miembro el líder ni lo ve: no lo aprueba.
    expect(
      (await agent.post(`/api/gastos/${nuevo.id}/revision`).send({ aprobar: true })).status,
    ).toBe(404);
    expect((await agent.post(`/api/gastos/${taxi?.id ?? ''}/reintegro`)).status).toBe(403);

    await verComo(agent, 'finanzas');
    await agent.post(`/api/gastos/${nuevo.id}/revision`).send({ aprobar: false }).expect(400);
    await agent
      .post(`/api/gastos/${nuevo.id}/revision`)
      .send({ aprobar: false, motivo: 'Sin comprobante válido' })
      .expect(200);
    const reintegrado = (await agent.post(`/api/gastos/${taxi?.id ?? ''}/reintegro`).expect(200))
      .body as Gasto;
    expect(reintegrado.reintegro).toBe('reintegrado');
    expect((await agent.delete(`/api/gastos/${taxi?.id ?? ''}`)).status).toBe(409);

    // Aprobado y re-facturable: aparece en «Para facturar» y entra solo en el borrador.
    await verComo(agent, null);
    const facturable = (await agent.get('/api/facturable').expect(200)).body as Facturable[];
    const turnos = facturable.find((f) => f.gastos.some((g) => g.id === taxi?.id));
    expect(turnos?.gastos).toHaveLength(1);
    const [talonario] = (await agent.get('/api/talonarios').expect(200)).body as { id: string }[];
    const { id: borrador } = (
      await agent
        .post('/api/comprobantes/desde-proyecto')
        .send({ proyectoId: turnos?.proyecto.id, talonarioId: talonario?.id })
        .expect(201)
    ).body as { id: string };
    const detalle = (await agent.get(`/api/comprobantes/${borrador}`).expect(200)).body as {
      items: { descripcion: string; precioUnitario: number }[];
    };
    expect(detalle.items).toContainEqual(
      expect.objectContaining({
        descripcion: expect.stringContaining('Radio Taxi') as string,
        precioUnitario: 8500,
      }),
    );
    expect((await gastos(agent)).find((g) => g.id === taxi?.id)?.facturadoEn).toBe(borrador);
    await agent.delete(`/api/comprobantes/${borrador}`).expect(204);
    expect((await gastos(agent)).find((g) => g.id === taxi?.id)?.facturadoEn).toBeNull();
  });

  it('marca los posibles duplicados y administración aprueba sus propios gastos al cargarlos', async () => {
    const { agent } = await invitado('gas-dup');
    const g = {
      fecha: '2026-12-03',
      proveedor: 'Imprenta Norte',
      descripcion: 'Tarjetas',
      categoria: 'oficina',
      neto: 1000,
      iva: 210,
    };
    const primero = (await agent.post('/api/gastos').send(g).expect(201)).body as Gasto;
    expect(primero).toMatchObject({ estado: 'aprobado', posibleDuplicado: false });
    const segundo = (
      await agent
        .post('/api/gastos')
        .send({ ...g, proveedor: 'imprenta norte' })
        .expect(201)
    ).body as Gasto;
    expect(segundo.posibleDuplicado).toBe(true);
  });
});
