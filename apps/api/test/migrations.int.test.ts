import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { createDb } from '../src/db/index.js';
import { createMigrator } from '../src/db/migrator.js';

// Solo contra un Postgres local (el servicio del CI): nunca contra Neon.
const url = process.env.TEST_DATABASE_URL;
if (!url || !/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  throw new Error('TEST_DATABASE_URL tiene que apuntar a un Postgres local');
}
const db = createDb(url, 2);
afterAll(() => db.destroy());

describe('migraciones', () => {
  it('llegan a la última y se pueden deshacer y rehacer', async () => {
    const migrator = createMigrator(db);
    expect((await migrator.migrateToLatest()).error).toBeUndefined();
    const { rows } = await sql<{ name: string }>`
      insert into tenants (name, plan) values (${'Prueba ' + String(Date.now())}, 'freelancer')
      returning name`.execute(db);
    expect(rows[0]?.name).toMatch(/^Prueba /);
    expect((await migrator.migrateDown()).error).toBeUndefined();
    expect((await migrator.migrateToLatest()).error).toBeUndefined();
  });

  it('rechaza un plan que no existe', async () => {
    await expect(
      sql`insert into tenants (name, plan) values ('x', 'oro')`.execute(db),
    ).rejects.toThrow(/check/);
  });
});
