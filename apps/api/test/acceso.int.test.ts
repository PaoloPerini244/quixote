import { ROLES, puede, sesionSchema, type Rol } from '@quixote/shared';
import argon2 from 'argon2';
import { sql } from 'kysely';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccesoService } from '../src/acceso/servicio.js';
import { createDb, withTenant } from '../src/db/index.js';
import { createMigrator } from '../src/db/migrator.js';
import { createApp } from '../src/http/app.js';

// Solo contra un Postgres local (el servicio del CI): nunca contra Neon.
const url = process.env.TEST_DATABASE_URL;
if (!url || !/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  throw new Error('TEST_DATABASE_URL tiene que apuntar a un Postgres local');
}
const db = createDb(url, 4);
const service = createAccesoService(db, 'secreto-de-prueba-de-al-menos-32-caracteres');
const PASSWORD = 'contraseña del dueño de prueba';
const WEB = 'http://localhost:5190';
// Cada corrida (y su reintento) usa sus propios mails e IPs: la base es compartida.
const corrida = `${String(Date.now())}-${String(Math.random()).slice(2, 8)}`;
let ipN = 0;
const nuevaIp = () => `10.${String(Math.floor(Math.random() * 200))}.${String(ipN++ % 250)}.7`;

let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  expect((await createMigrator(db).migrateToLatest()).error).toBeUndefined();
  app = createApp({
    logger: pino({ level: 'silent' }),
    health: { pingDb: () => Promise.resolve(true), version: 'test' },
    acceso: {
      service,
      // El token «falla» simula un captcha no resuelto.
      verifyTurnstile: (token) => Promise.resolve(token !== 'falla'),
      ownerPasswordHash: await argon2.hash(PASSWORD, { memoryCost: 8192, timeCost: 1 }),
      webUrl: WEB,
      secureCookies: false,
    },
  });
});
afterAll(() => db.destroy());

function pedir(nombre: string, ip = nuevaIp(), turnstileToken = 'ok') {
  return request(app)
    .post('/api/acceso/pedidos')
    .set('X-Forwarded-For', ip)
    .send({
      nombre,
      email: `${nombre}-${corrida}@prueba.com`,
      empresa: `${nombre} SA`,
      turnstileToken,
    });
}

async function admin() {
  const agent = request.agent(app);
  await agent.post('/api/admin/sesion').send({ password: PASSWORD }).expect(201);
  return agent;
}

/** Pide acceso, lo aprueba y entra con el enlace: devuelve el agente con la sesión del invitado. */
async function invitado(nombre: string) {
  await pedir(nombre).expect(201);
  const dueno = await admin();
  const pedidos = (await dueno.get('/api/admin/pedidos').expect(200)).body as {
    id: string;
    email: string;
  }[];
  const pedido = pedidos.find((p) => p.email === `${nombre}-${corrida}@prueba.com`);
  if (!pedido) throw new Error('No apareció el pedido');
  const { enlace } = (await dueno.post(`/api/admin/pedidos/${pedido.id}/invitacion`).expect(201))
    .body as { enlace: string };
  const token = enlace.split('#')[1] ?? '';
  const agent = request.agent(app);
  await agent.post('/api/acceso/invitacion').send({ token }).expect(201);
  const sesion = sesionSchema.parse((await agent.get('/api/sesion').expect(200)).body);
  return { agent, sesion, token, pedidoId: pedido.id, dueno };
}

describe('pedir acceso', () => {
  it('pide Turnstile y como mucho 3 pedidos por IP por día', async () => {
    const ip = nuevaIp();
    await pedir('captcha', ip, 'falla').expect(400);
    for (const n of [1, 2, 3]) await pedir(`tope${String(n)}`, ip).expect(201);
    const res = await pedir('tope4', ip).expect(429);
    expect(res.body).toMatchObject({ error: { code: 'demasiados_pedidos' } });
  });

  it('rechaza datos inválidos y escrituras desde otro origen', async () => {
    await request(app).post('/api/acceso/pedidos').send({ nombre: 'x' }).expect(400);
    await request(app)
      .post('/api/acceso/pedidos')
      .set('Origin', 'https://otro-sitio.com')
      .send({})
      .expect(403);
  });
});

describe('/admin', () => {
  it('pide la contraseña del dueño', async () => {
    await request(app).get('/api/admin/pedidos').expect(401);
    await request(app).post('/api/admin/sesion').send({ password: 'otra' }).expect(401);
    const dueno = await admin();
    await dueno.get('/api/admin/sesion').expect(200);
    await dueno.delete('/api/sesion').expect(204);
    await dueno.get('/api/admin/pedidos').expect(401);
  });

  it('un invitado no entra a /admin', async () => {
    const { agent } = await invitado('curioso');
    await agent.get('/api/admin/pedidos').expect(401);
  });
});

describe('invitación y cuenta de ejemplo', () => {
  it('crea la cuenta Empresas con el invitado como Dueño y un usuario por rol', async () => {
    const { agent, sesion, token } = await invitado('ana');
    expect(sesion.usuario).toMatchObject({ rol: 'duenio', nombre: 'ana' });
    expect(sesion.cuenta).toMatchObject({ nombre: 'ana SA', plan: 'empresas' });
    const venceEn = new Date(sesion.venceEl).getTime() - Date.now();
    expect(venceEn).toBeGreaterThan(6.9 * 24 * 3600 * 1000);
    const equipo = (await agent.get('/api/equipo').expect(200)).body as { rol: Rol }[];
    expect(equipo.map((u) => u.rol).sort()).toEqual([...ROLES].sort());

    // Volver a entrar con el mismo enlace abre otra sesión en la misma cuenta, sin duplicarla.
    const otra = request.agent(app);
    await otra.post('/api/acceso/invitacion').send({ token }).expect(201);
    const segunda = sesionSchema.parse((await otra.get('/api/sesion').expect(200)).body);
    expect(segunda.cuenta.id).toBe(sesion.cuenta.id);
    expect((await otra.get('/api/equipo').expect(200)).body).toHaveLength(8);
  });

  it('un enlace nuevo revoca el anterior y borra su cuenta', async () => {
    const { token, pedidoId, dueno, sesion } = await invitado('bruno');
    await dueno.post(`/api/admin/pedidos/${pedidoId}/invitacion`).expect(201);
    await request(app).post('/api/acceso/invitacion').send({ token }).expect(410);
    const quedan = await db.selectFrom('tenants').where('id', '=', sesion.cuenta.id).execute();
    expect(quedan).toHaveLength(0);
  });

  it('al vencer se borra la cuenta con sus usuarios y sesiones, y el enlace deja de andar', async () => {
    const { agent, token, sesion } = await invitado('carla');
    await db
      .updateTable('tenants')
      .set({ demo_vence_el: sql<Date>`now() - interval '1 minute'` })
      .where('id', '=', sesion.cuenta.id)
      .execute();
    await db
      .updateTable('invitaciones')
      .set({ vence_el: sql<Date>`now() - interval '1 minute'` })
      .where('tenant_id', '=', sesion.cuenta.id)
      .execute();
    const borradas: string[] = [];
    const conArchivos = createAccesoService(
      db,
      'secreto-de-prueba-de-al-menos-32-caracteres',
      (ids) => {
        borradas.push(...ids);
        return Promise.resolve();
      },
    );
    expect((await conArchivos.purgarVencidas()).cuentas).toBeGreaterThanOrEqual(1);
    // Avisa qué cuentas borró, para sacar también sus archivos del almacenamiento.
    expect(borradas).toContain(sesion.cuenta.id);
    // La conexión de prueba es superusuario: ve todas las filas aunque haya RLS.
    const usuarios = await db
      .selectFrom('usuarios')
      .where('tenant_id', '=', sesion.cuenta.id)
      .execute();
    expect(usuarios).toHaveLength(0);
    await agent.get('/api/sesion').expect(401);
    await request(app).post('/api/acceso/invitacion').send({ token }).expect(410);
  });

  it('un token inventado no entra', async () => {
    await request(app)
      .post('/api/acceso/invitacion')
      .send({ token: 'x'.repeat(43) })
      .expect(410);
  });
});

describe('aislamiento entre cuentas (RLS)', () => {
  it('cada invitado ve solo su equipo', async () => {
    const a = await invitado('daniela');
    const b = await invitado('esteban');
    const equipoA = (await a.agent.get('/api/equipo').expect(200)).body as { email: string }[];
    expect(equipoA.map((u) => u.email)).toContain(`daniela-${corrida}@prueba.com`);
    expect(equipoA.map((u) => u.email)).not.toContain(`esteban-${corrida}@prueba.com`);
    expect(b.sesion.cuenta.id).not.toBe(a.sesion.cuenta.id);
  });

  it('la base no deja leer ni escribir filas de otra cuenta, ni nada sin cuenta', async () => {
    const a = await invitado('fede');
    const b = await invitado('gabi');
    const deB = await withTenant(db, a.sesion.cuenta.id, (trx) =>
      trx.selectFrom('usuarios').selectAll().where('tenant_id', '=', b.sesion.cuenta.id).execute(),
    );
    expect(deB).toHaveLength(0);

    await expect(
      withTenant(db, a.sesion.cuenta.id, (trx) =>
        trx
          .insertInto('usuarios')
          .values({
            tenant_id: b.sesion.cuenta.id,
            nombre: 'intruso',
            email: 'x@x.com',
            rol: 'lectura',
          })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);

    const sinCuenta = await db.transaction().execute(async (trx) => {
      await sql`set local role quixote_app`.execute(trx);
      return trx.selectFrom('usuarios').selectAll().execute();
    });
    expect(sinCuenta).toHaveLength(0);
  });

  it('el rol de la app no puede cambiar el esquema', async () => {
    await expect(
      db.transaction().execute(async (trx) => {
        await sql`set local role quixote_app`.execute(trx);
        await sql`alter table usuarios disable row level security`.execute(trx);
      }),
    ).rejects.toThrow(/owner|permiso|permission/);
  });
});

describe('roles y «ver como»', () => {
  it('cada rol ve el equipo solo si su permiso lo deja', async () => {
    const { agent } = await invitado('helena');
    for (const rol of ROLES) {
      const res = await agent.put('/api/sesion/ver-como').send({ rol }).expect(200);
      const sesion = sesionSchema.parse(res.body);
      expect(sesion.viendoComo.rol).toBe(rol);
      expect(sesion.usuario.rol).toBe('duenio');
      await agent.get('/api/equipo').expect(puede(rol, 'equipo') ? 200 : 403);
    }
    const vuelta = sesionSchema.parse(
      (await agent.put('/api/sesion/ver-como').send({ rol: null }).expect(200)).body,
    );
    expect(vuelta.viendoComo.rol).toBe('duenio');
    await agent.get('/api/equipo').expect(200);
  });

  it('solo el Dueño puede ver como otro rol', async () => {
    const { sesion } = await invitado('ivan');
    const contador = await withTenant(db, sesion.cuenta.id, (trx) =>
      trx
        .selectFrom('usuarios')
        .select('id')
        .where('rol', '=', 'contador')
        .executeTakeFirstOrThrow(),
    );
    await expect(
      service.verComo(
        {
          id: crypto.randomUUID(),
          tipo: 'invitado',
          tenantId: sesion.cuenta.id,
          usuarioId: contador.id,
          viendoComoId: null,
        },
        'administrador',
      ),
    ).rejects.toThrow(/Solo el Dueño/);
  });

  it('sin sesión no hay datos de la cuenta', async () => {
    await request(app).get('/api/sesion').expect(401);
    await request(app).get('/api/equipo').expect(401);
  });
});
