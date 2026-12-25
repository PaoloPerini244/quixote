import { migracionMotor } from '@paoloperini/motor';
import { sql, type Kysely } from 'kysely';

const motor = migracionMotor({
  tablaEmpresas: 'tenants',
  rls: { variable: 'app.tenant_id', rol: 'quixote_app' },
});

/**
 * Motor de reglas (hito 7, decisión 0007). Las tablas del motor las trae el paquete (`rules`,
 * `rule_versions`, `outbox_events`, `executions`, `execution_steps`, con `org_id` = la cuenta). Lo
 * propio de Quixote:
 *
 * - **De dónde salen los eventos:** disparadores de la base que escriben en la bandeja de salida en
 *   la misma transacción que el cambio, así ningún servicio puede olvidarse de avisar. Las horas
 *   enviadas generan un solo evento por persona, proyecto y día (`dedupe_key`), no uno por renglón.
 *   Los eventos por tiempo y umbral (viernes sin horas, cronómetro olvidado, 80 % de consumo) los
 *   genera el programador (`motor/programador.ts`).
 * - **`avisos`:** lo que deja la acción «avisar» para una persona (la campana de la app).
 * - **`movimientos.sugerencia`:** lo que una regla propone para un movimiento bancario repetido
 *   (comisión, impuesto a los débitos y créditos); crear el gasto lo confirma una persona.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await motor.up(db);

  await db.schema
    .createTable('avisos')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('tenant_id', 'uuid', (c) => c.notNull().references('tenants.id').onDelete('cascade'))
    .addColumn('usuario_id', 'uuid', (c) => c.notNull())
    .addColumn('titulo', 'text', (c) => c.notNull())
    .addColumn('detalle', 'text')
    .addColumn('enlace', 'text')
    .addColumn('ejecucion_id', 'uuid')
    .addColumn('leido_el', 'timestamptz')
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addForeignKeyConstraint(
      'avisos_usuario_fkey',
      ['tenant_id', 'usuario_id'],
      'usuarios',
      ['tenant_id', 'id'],
      (c) => c.onDelete('cascade'),
    )
    .execute();
  await db.schema
    .createIndex('avisos_usuario_idx')
    .on('avisos')
    .columns(['tenant_id', 'usuario_id', 'creado_el'])
    .execute();
  await sql`alter table avisos enable row level security`.execute(db);
  await sql`alter table avisos force row level security`.execute(db);
  await sql`create policy aislamiento_tenant on avisos
    using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`.execute(db);
  await sql`grant select, insert, update, delete on avisos to quixote_app`.execute(db);

  await db.schema.alterTable('movimientos').addColumn('sugerencia', 'jsonb').execute();

  await sql`
    create function quixote_a_evento() returns trigger language plpgsql as $$
    declare
      tipo text;
      entidad text;
      registro text;
      clave text;
    begin
      if tg_table_name = 'proyectos' then
        tipo := 'proyecto.creado'; entidad := 'proyecto'; registro := new.id::text;
      elsif tg_table_name = 'horas' then
        if new.estado <> 'enviada' or old.estado = 'enviada' then return null; end if;
        tipo := 'horas.enviadas'; entidad := 'proyecto'; registro := new.proyecto_id::text;
        clave := 'horas.enviadas:' || new.usuario_id || ':' || new.proyecto_id || ':' || current_date;
      elsif tg_table_name = 'hitos' then
        if new.estado <> 'cumplido' or old.estado = 'cumplido' then return null; end if;
        tipo := 'hito.cumplido'; entidad := 'hito'; registro := new.id::text;
      elsif tg_table_name = 'comprobantes' then
        if new.estado <> 'emitido' or old.estado = 'emitido' then return null; end if;
        tipo := 'comprobante.emitido'; entidad := 'comprobante'; registro := new.id::text;
      elsif tg_table_name = 'gastos' then
        tipo := 'gasto.cargado'; entidad := 'gasto'; registro := new.id::text;
      elsif tg_table_name = 'movimientos' then
        tipo := 'movimiento.importado'; entidad := 'movimiento'; registro := new.id::text;
      else
        return null;
      end if;
      insert into outbox_events (org_id, type, entity, record_id, dedupe_key)
      values (new.tenant_id, tipo, entidad, registro, clave)
      on conflict (org_id, dedupe_key) do nothing;
      return null;
    end $$`.execute(db);
  for (const [tabla, cuando] of [
    ['proyectos', 'after insert'],
    ['horas', 'after update of estado'],
    ['hitos', 'after update of estado'],
    ['comprobantes', 'after update of estado'],
    ['gastos', 'after insert'],
    ['movimientos', 'after insert'],
  ] as const) {
    await sql`create trigger ${sql.id(`${tabla}_eventos`)} ${sql.raw(cuando)} on ${sql.table(tabla)}
      for each row execute function quixote_a_evento()`.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const tabla of ['proyectos', 'horas', 'hitos', 'comprobantes', 'gastos', 'movimientos']) {
    await sql`drop trigger if exists ${sql.id(`${tabla}_eventos`)} on ${sql.table(tabla)}`.execute(
      db,
    );
  }
  await sql`drop function if exists quixote_a_evento()`.execute(db);
  await db.schema.alterTable('movimientos').dropColumn('sugerencia').execute();
  await db.schema.dropTable('avisos').execute();
  await motor.down(db);
}
