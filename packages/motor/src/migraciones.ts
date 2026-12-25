import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

export interface OpcionesMigracion {
  /** Tabla de empresas a la que apunta `org_id` (en Trebol, `organizations`). */
  tablaEmpresas: string;
  /**
   * Aislamiento por empresa con RLS: la variable de la transacción que tiene la empresa activa y
   * el rol con el que corre la app. Sin esto, la app filtra por `org_id` por su cuenta.
   */
  rls?: { variable: string; rol: string };
}

const TABLAS = [
  'rules',
  'rule_versions',
  'outbox_events',
  'executions',
  'execution_steps',
] as const;

/**
 * Las tablas del motor, para que cada app las cree en su base con su propio migrador:
 *
 * - `rules` y `rule_versions`: cada guardado es una versión nueva; una ejecución sigue con la versión
 *   con la que empezó (nunca se mezclan pasos de dos versiones).
 * - `outbox_events`: la bandeja de salida. Se escribe en la misma transacción que el cambio. La
 *   `chain` se completa sola desde `motor.cadena` cuando el evento nace dentro de una acción.
 * - `executions`: una por regla y evento (clave única: el mismo evento dos veces no corre dos veces).
 * - `execution_steps`: un renglón por paso (clave única ejecución + paso: un reintento no repite lo
 *   que ya salió bien).
 *
 * Con `rls`, las tablas tienen RLS (sin FORCE): la app, con su rol, ve solo su empresa; las
 * funciones `motor_*` (SECURITY DEFINER, del dueño) le dan al trabajador solo los ids pendientes de
 * todas las empresas, y después cada trabajo corre dentro de su empresa.
 */
export function migracionMotor(opciones: OpcionesMigracion): Required<Migration> {
  return {
    async up(db: Kysely<unknown>) {
      const empresa = `${opciones.tablaEmpresas}.id`;
      const base = (nombre: string) =>
        db.schema
          .createTable(nombre)
          .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
          .addColumn('org_id', 'uuid', (c) => c.notNull().references(empresa).onDelete('cascade'));
      const ahora = sql`now()`;

      await base('rules')
        .addColumn('name', 'text', (c) => c.notNull())
        .addColumn('status', 'text', (c) =>
          c
            .notNull()
            .defaultTo('inactiva')
            .check(sql`status in ('activa', 'pausada', 'inactiva')`),
        )
        .addColumn('trigger_key', 'text', (c) => c.notNull())
        .addColumn('current_version', 'integer', (c) => c.notNull().defaultTo(1))
        .addColumn('template_key', 'text')
        .addColumn('created_by', 'uuid')
        .addColumn('updated_by', 'uuid')
        .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(ahora))
        .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(ahora))
        .execute();
      // Las reglas se buscan por su disparador: no se revisan todas en cada evento.
      await db.schema
        .createIndex('rules_trigger_idx')
        .on('rules')
        .columns(['org_id', 'trigger_key', 'status'])
        .execute();

      await base('rule_versions')
        .addColumn('rule_id', 'uuid', (c) => c.notNull().references('rules.id').onDelete('cascade'))
        .addColumn('version', 'integer', (c) => c.notNull())
        .addColumn('definition', 'jsonb', (c) => c.notNull())
        .addColumn('created_by', 'uuid')
        .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(ahora))
        .addUniqueConstraint('rule_versions_unica', ['rule_id', 'version'])
        .execute();

      await base('outbox_events')
        .addColumn('type', 'text', (c) => c.notNull())
        .addColumn('entity', 'text', (c) => c.notNull())
        .addColumn('record_id', 'text', (c) => c.notNull())
        .addColumn('rule_id', 'uuid', (c) => c.references('rules.id').onDelete('cascade'))
        .addColumn('data', 'jsonb', (c) => c.notNull().defaultTo(sql`'{}'::jsonb`))
        .addColumn('dedupe_key', 'text')
        .addColumn('chain', 'jsonb', (c) =>
          c.defaultTo(sql`nullif(current_setting('motor.cadena', true), '')::jsonb`),
        )
        .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(ahora))
        .addColumn('dispatched_at', 'timestamptz')
        .addUniqueConstraint('outbox_events_unico', ['org_id', 'dedupe_key'])
        .execute();
      await sql`create index outbox_events_pendientes_idx on outbox_events (created_at)
        where dispatched_at is null`.execute(db);
      await db.schema
        .createIndex('outbox_events_tipo_idx')
        .on('outbox_events')
        .columns(['org_id', 'type', 'created_at'])
        .execute();

      await base('executions')
        .addColumn('rule_id', 'uuid', (c) => c.notNull().references('rules.id').onDelete('cascade'))
        .addColumn('rule_version', 'integer', (c) => c.notNull())
        .addColumn('event_id', 'uuid', (c) => c.references('outbox_events.id').onDelete('set null'))
        .addColumn('entity', 'text', (c) => c.notNull())
        .addColumn('record_id', 'text', (c) => c.notNull())
        .addColumn('status', 'text', (c) =>
          c
            .notNull()
            .check(
              sql`status in ('pendiente', 'corriendo', 'esperando', 'reintentando', 'completada', 'fallida', 'cancelada', 'salteada')`,
            ),
        )
        .addColumn('next_step', 'integer', (c) => c.notNull().defaultTo(0))
        .addColumn('attempts', 'integer', (c) => c.notNull().defaultTo(0))
        .addColumn('wake_at', 'timestamptz')
        .addColumn('conditions', 'jsonb', (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
        .addColumn('chain_depth', 'integer', (c) => c.notNull().defaultTo(0))
        .addColumn('error', 'text')
        .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(ahora))
        .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(ahora))
        .addColumn('finished_at', 'timestamptz')
        .addUniqueConstraint('executions_unica', ['rule_id', 'event_id'])
        .execute();
      await sql`create index executions_despertar_idx on executions (wake_at)
        where status in ('esperando', 'reintentando')`.execute(db);
      await db.schema
        .createIndex('executions_regla_idx')
        .on('executions')
        .columns(['rule_id', 'created_at'])
        .execute();
      await db.schema
        .createIndex('executions_registro_idx')
        .on('executions')
        .columns(['rule_id', 'record_id', 'created_at'])
        .execute();
      await db.schema
        .createIndex('executions_org_mes_idx')
        .on('executions')
        .columns(['org_id', 'created_at'])
        .execute();

      await base('execution_steps')
        .addColumn('execution_id', 'uuid', (c) =>
          c.notNull().references('executions.id').onDelete('cascade'),
        )
        .addColumn('step_index', 'integer', (c) => c.notNull())
        .addColumn('kind', 'text', (c) => c.notNull())
        .addColumn('status', 'text', (c) =>
          c.notNull().check(sql`status in ('hecho', 'fallo', 'esperando')`),
        )
        .addColumn('summary', 'text')
        .addColumn('ref_table', 'text')
        .addColumn('ref_id', 'text')
        .addColumn('error', 'text')
        .addColumn('attempts', 'integer', (c) => c.notNull().defaultTo(1))
        .addColumn('duration_ms', 'integer', (c) => c.notNull().defaultTo(0))
        .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(ahora))
        .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(ahora))
        .addUniqueConstraint('execution_steps_unico', ['execution_id', 'step_index'])
        .execute();

      // Lo único que el trabajador ve de todas las empresas: qué ids están pendientes.
      await sql`
        create function motor_eventos_pendientes(limite integer)
        returns table (id uuid, org_id uuid)
        language sql security definer set search_path = public as $$
          select e.id, e.org_id from outbox_events e
          where e.dispatched_at is null order by e.created_at limit limite
        $$`.execute(db);
      await sql`
        create function motor_ejecuciones_vencidas(limite integer)
        returns table (id uuid, org_id uuid)
        language sql security definer set search_path = public as $$
          select x.id, x.org_id from executions x join rules r on r.id = x.rule_id
          where x.status in ('esperando', 'reintentando') and x.wake_at <= now()
            and r.status = 'activa'
          order by x.wake_at limit limite
        $$`.execute(db);
      await sql`
        create function motor_reglas_inactividad()
        returns table (id uuid, org_id uuid)
        language sql security definer set search_path = public as $$
          select r.id, r.org_id from rules r
          where r.status = 'activa' and r.trigger_key like 'inactividad:%'
        $$`.execute(db);
      for (const fn of [
        'motor_eventos_pendientes(integer)',
        'motor_ejecuciones_vencidas(integer)',
        'motor_reglas_inactividad()',
      ])
        await sql.raw(`revoke all on function ${fn} from public`).execute(db);

      if (opciones.rls) {
        const { variable, rol } = opciones.rls;
        const org = sql`nullif(current_setting(${sql.lit(variable)}, true), '')::uuid`;
        for (const tabla of TABLAS) {
          await sql`alter table ${sql.table(tabla)} enable row level security`.execute(db);
          await sql`create policy aislamiento_org on ${sql.table(tabla)}
            using (org_id = ${org}) with check (org_id = ${org})`.execute(db);
          await sql`grant select, insert, update, delete on ${sql.table(tabla)} to ${sql.id(rol)}`.execute(
            db,
          );
        }
        for (const fn of [
          'motor_eventos_pendientes(integer)',
          'motor_ejecuciones_vencidas(integer)',
          'motor_reglas_inactividad()',
        ])
          await sql
            .raw(`grant execute on function ${fn} to "${rol.replaceAll('"', '')}"`)
            .execute(db);
      }
    },

    async down(db: Kysely<unknown>) {
      await sql`drop function if exists motor_reglas_inactividad()`.execute(db);
      await sql`drop function if exists motor_ejecuciones_vencidas(integer)`.execute(db);
      await sql`drop function if exists motor_eventos_pendientes(integer)`.execute(db);
      for (const tabla of [...TABLAS].reverse()) await db.schema.dropTable(tabla).execute();
    },
  };
}
