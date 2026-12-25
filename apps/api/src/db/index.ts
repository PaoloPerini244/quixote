import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import type { Database } from './types.js';

export type Db = Kysely<Database>;

// `date` (OID 1082) como string `YYYY-MM-DD`: un Date lo correría según la zona horaria del proceso.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);
// `numeric` (montos, horas) y `bigint` (count) como number: alcanza para montos de hasta 2^53.
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (value) => Number(value));
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

/**
 * Pool de conexiones. Neon corta las conexiones al suspenderse: sin quien escuche `error`, Node
 * tira abajo el proceso. Se escucha en cada conexión porque el pool deja de hacerlo mientras está
 * prestada (por ejemplo, entre dos consultas de una transacción).
 */
export function createPool(
  connectionString: string,
  max: number,
  alFallar: (err: Error) => void,
): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max,
    connectionTimeoutMillis: 15_000,
    keepAlive: true,
  });
  pool.on('connect', (client) => {
    client.on('error', alFallar);
  });
  // El error de una conexión ociosa ya lo informó la propia conexión.
  pool.on('error', () => undefined);
  return pool;
}

export function createDb(
  connectionString: string,
  max = 10,
  alFallar: (err: Error) => void = () => undefined,
): Db {
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool: createPool(connectionString, max, alFallar) }),
  });
}

/** true si la base responde a un `select 1`. */
export async function pingDb<DB>(db: Kysely<DB>): Promise<boolean> {
  try {
    await sql`select 1`.execute(db);
    return true;
  } catch {
    return false;
  }
}

/**
 * Transacción dentro de una cuenta: pasa al rol `quixote_app` (sin dueño ni superusuario, así el
 * RLS se aplica siempre) y fija `app.tenant_id` solo para esta transacción. El pooler de Neon
 * reparte conexiones por transacción: un `set` de sesión se filtraría a otro pedido.
 */
export function withTenant<T>(db: Db, tenantId: string, fn: (trx: Db) => Promise<T>): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await enterTenant(trx, tenantId);
    return fn(trx);
  });
}

/** Lo mismo dentro de una transacción ya abierta (por ejemplo, al crear la cuenta). */
export async function enterTenant(trx: Db, tenantId: string): Promise<void> {
  await sql`set local role quixote_app`.execute(trx);
  await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
}
