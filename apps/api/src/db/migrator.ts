import type { Kysely } from 'kysely';
import { Migrator, type Migration, type MigrationProvider } from 'kysely/migration';
import * as m0001 from './migrations/0001_tenants.js';
import * as m0002 from './migrations/0002_acceso_demo.js';
import * as m0003 from './migrations/0003_clientes_proyectos_horas.js';
import * as m0004 from './migrations/0004_facturacion.js';
import * as m0005 from './migrations/0005_cobranzas_gastos.js';
import * as m0006 from './migrations/0006_finanzas.js';
import * as m0007 from './migrations/0007_motor.js';
import * as m0008 from './migrations/0008_cobros_en_dolares.js';

/**
 * Las migraciones, importadas una por una (no con `FileMigrationProvider`): el `import()` de Kysely
 * es el nativo de Node, que en los tests no pasa por Vite y no encuentra los `./x.js` de un paquete
 * en TypeScript como el motor. Con imports estáticos, Vitest y tsx las cargan como al resto del
 * código. Cada migración nueva se suma acá, con el nombre de su archivo.
 */
export const MIGRATIONS: Record<string, Migration> = {
  '0001_tenants': m0001,
  '0002_acceso_demo': m0002,
  '0003_clientes_proyectos_horas': m0003,
  '0004_facturacion': m0004,
  '0005_cobranzas_gastos': m0005,
  '0006_finanzas': m0006,
  '0007_motor': m0007,
  '0008_cobros_en_dolares': m0008,
};

const provider: MigrationProvider = { getMigrations: () => Promise.resolve(MIGRATIONS) };

export function createMigrator<DB>(db: Kysely<DB>): Migrator {
  return new Migrator({ db, provider });
}

export async function pendingMigrations<DB>(db: Kysely<DB>): Promise<string[]> {
  const migrations = await createMigrator(db).getMigrations();
  return migrations.filter((m) => m.executedAt === undefined).map((m) => m.name);
}
