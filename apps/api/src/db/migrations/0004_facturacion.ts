import { sql, type Kysely } from 'kysely';

/**
 * Facturación (P3) con comprobantes de demostración, sin ARCA (decisión 0019).
 *
 * Mismo modelo que 0003: `tenant_id` con RLS (ENABLE + FORCE y `aislamiento_tenant`) y FK
 * compuestas `(tenant_id, x_id)`. La numeración sale de `numeradores` (un contador por talonario,
 * tipo y letra que se incrementa dentro de la transacción de la emisión: sin huecos ni repetidos).
 * Un comprobante emitido es inmutable: lo garantiza un trigger, no solo la API.
 */
const TABLAS = ['talonarios', 'numeradores', 'comprobantes', 'comprobante_items'] as const;

const CONDICIONES_CLIENTE = sql`('responsable_inscripto', 'monotributo', 'exento', 'consumidor_final', 'exterior')`;

export async function up(db: Kysely<unknown>): Promise<void> {
  const tenant = (t: string) =>
    db.schema
      .createTable(t)
      .addColumn('tenant_id', 'uuid', (c) =>
        c.notNull().references('tenants.id').onDelete('cascade'),
      );

  // Factura E: clientes del exterior.
  await sql`alter table clientes drop constraint clientes_condicion_iva_check`.execute(db);
  await sql`alter table clientes add constraint clientes_condicion_iva_check
    check (condicion_iva in ${CONDICIONES_CLIENTE})`.execute(db);

  // P0: un talonario por punto de venta.
  await tenant('talonarios')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('punto_venta', 'integer', (c) =>
      c.notNull().check(sql`punto_venta between 1 and 99999`),
    )
    .addColumn('descripcion', 'text', (c) => c.notNull())
    .addColumn('activo', 'boolean', (c) => c.notNull().defaultTo(true))
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('talonarios_tenant_id_key', ['tenant_id', 'id'])
    .addUniqueConstraint('talonarios_tenant_punto_key', ['tenant_id', 'punto_venta'])
    .execute();

  await tenant('numeradores')
    .addColumn('talonario_id', 'uuid', (c) => c.notNull())
    .addColumn('tipo', 'text', (c) => c.notNull())
    .addColumn('letra', 'text', (c) => c.notNull())
    .addColumn('ultimo', 'integer', (c) => c.notNull().check(sql`ultimo >= 1`))
    .addPrimaryKeyConstraint('numeradores_pk', ['talonario_id', 'tipo', 'letra'])
    .addForeignKeyConstraint(
      'numeradores_talonario_fk',
      ['tenant_id', 'talonario_id'],
      'talonarios',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .execute();

  await tenant('comprobantes')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('tipo', 'text', (c) =>
      c.notNull().check(sql`tipo in ('factura', 'nota_credito', 'nota_debito')`),
    )
    .addColumn('letra', 'text', (c) => c.notNull().check(sql`letra in ('A', 'B', 'C', 'E')`))
    .addColumn('talonario_id', 'uuid', (c) => c.notNull())
    .addColumn('numero', 'integer')
    .addColumn('estado', 'text', (c) =>
      c
        .notNull()
        .defaultTo('borrador')
        .check(sql`estado in ('borrador', 'emitido')`),
    )
    .addColumn('cliente_id', 'uuid', (c) => c.notNull())
    .addColumn('proyecto_id', 'uuid')
    .addColumn('asociado_id', 'uuid')
    .addColumn('moneda', 'text', (c) =>
      c
        .notNull()
        .defaultTo('ARS')
        .check(sql`moneda in ('ARS', 'USD')`),
    )
    .addColumn('neto', 'numeric(14, 2)', (c) => c.notNull().defaultTo(0))
    .addColumn('iva', 'numeric(14, 2)', (c) => c.notNull().defaultTo(0))
    .addColumn('total', 'numeric(14, 2)', (c) => c.notNull().defaultTo(0))
    .addColumn('observaciones', 'text')
    .addColumn('fecha', 'date')
    // Emisor y receptor como quedaron al emitir: si después cambia el cliente, la factura no.
    .addColumn('emisor', 'jsonb')
    .addColumn('receptor', 'jsonb')
    .addColumn('creado_por', 'uuid')
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('emitido_el', 'timestamptz')
    .addColumn('enviado_el', 'timestamptz')
    .addColumn('enviado_a', 'text')
    .addUniqueConstraint('comprobantes_tenant_id_key', ['tenant_id', 'id'])
    .addUniqueConstraint('comprobantes_numero_key', ['talonario_id', 'tipo', 'letra', 'numero'])
    .addCheckConstraint(
      'comprobantes_emitido',
      sql`(estado = 'borrador' and numero is null) or
        (estado = 'emitido' and numero is not null and fecha is not null and emisor is not null
          and receptor is not null)`,
    )
    .addCheckConstraint(
      'comprobantes_nota_asociada',
      sql`(tipo = 'factura') = (asociado_id is null)`,
    )
    .addForeignKeyConstraint(
      'comprobantes_talonario_fk',
      ['tenant_id', 'talonario_id'],
      'talonarios',
      ['tenant_id', 'id'],
    )
    .addForeignKeyConstraint('comprobantes_cliente_fk', ['tenant_id', 'cliente_id'], 'clientes', [
      'tenant_id',
      'id',
    ])
    .addForeignKeyConstraint(
      'comprobantes_proyecto_fk',
      ['tenant_id', 'proyecto_id'],
      'proyectos',
      ['tenant_id', 'id'],
    )
    .addForeignKeyConstraint(
      'comprobantes_asociado_fk',
      ['tenant_id', 'asociado_id'],
      'comprobantes',
      ['tenant_id', 'id'],
    )
    .addForeignKeyConstraint(
      'comprobantes_creado_por_fk',
      ['tenant_id', 'creado_por'],
      'usuarios',
      ['tenant_id', 'id'],
    )
    .execute();

  await tenant('comprobante_items')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('comprobante_id', 'uuid', (c) => c.notNull())
    .addColumn('descripcion', 'text', (c) => c.notNull())
    .addColumn('cantidad', 'numeric(12, 2)', (c) => c.notNull().check(sql`cantidad > 0`))
    .addColumn('precio_unitario', 'numeric(14, 2)', (c) =>
      c.notNull().check(sql`precio_unitario >= 0`),
    )
    .addColumn('alicuota_iva', 'numeric(5, 2)', (c) =>
      c.notNull().check(sql`alicuota_iva in (0, 10.5, 21, 27)`),
    )
    .addColumn('neto', 'numeric(14, 2)', (c) => c.notNull())
    .addColumn('iva', 'numeric(14, 2)', (c) => c.notNull())
    .addColumn('orden', 'integer', (c) => c.notNull())
    .addForeignKeyConstraint(
      'comprobante_items_comprobante_fk',
      ['tenant_id', 'comprobante_id'],
      'comprobantes',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .execute();

  // Horas e hitos que factura un comprobante. Al borrar un borrador vuelven a quedar libres:
  // `set null (comprobante_id)` deja el tenant_id (Postgres 15+), que es parte de la FK.
  for (const t of ['horas', 'hitos']) {
    await sql`alter table ${sql.table(t)} add column comprobante_id uuid,
      add constraint ${sql.raw(`${t}_comprobante_fk`)} foreign key (tenant_id, comprobante_id)
        references comprobantes (tenant_id, id) on delete set null (comprobante_id)`.execute(db);
  }

  // Inmutabilidad: dentro de una cuenta, un emitido solo cambia en los datos del envío y nunca
  // se borra. Fuera de una cuenta (la purga de cuentas de ejemplo vencidas) se puede borrar.
  await sql`create function comprobante_inmutable() returns trigger language plpgsql as $$
    begin
      if coalesce(current_setting('app.tenant_id', true), '') = '' then
        return case when tg_op = 'DELETE' then old else new end;
      end if;
      if tg_op = 'DELETE' then
        if old.estado = 'emitido' then
          raise exception 'Un comprobante emitido no se borra' using errcode = 'P0001';
        end if;
        return old;
      end if;
      if old.estado = 'emitido' and
        (to_jsonb(new) - 'enviado_el' - 'enviado_a') <> (to_jsonb(old) - 'enviado_el' - 'enviado_a')
      then
        raise exception 'Un comprobante emitido no se modifica' using errcode = 'P0001';
      end if;
      return new;
    end $$`.execute(db);
  await sql`create trigger comprobantes_inmutables before update or delete on comprobantes
    for each row execute function comprobante_inmutable()`.execute(db);

  await sql`create function comprobante_item_inmutable() returns trigger language plpgsql as $$
    declare
      fila comprobante_items := case when tg_op = 'DELETE' then old else new end;
    begin
      if coalesce(current_setting('app.tenant_id', true), '') <> '' and exists (
        select 1 from comprobantes c where c.id = fila.comprobante_id and c.estado = 'emitido'
      ) then
        raise exception 'Los ítems de un comprobante emitido no se modifican' using errcode = 'P0001';
      end if;
      return fila;
    end $$`.execute(db);
  await sql`create trigger comprobante_items_inmutables
    before insert or update or delete on comprobante_items
    for each row execute function comprobante_item_inmutable()`.execute(db);

  const indices: [string, string, string[]][] = [
    ['comprobantes_cliente_idx', 'comprobantes', ['tenant_id', 'cliente_id']],
    ['comprobantes_proyecto_idx', 'comprobantes', ['tenant_id', 'proyecto_id']],
    ['comprobantes_asociado_idx', 'comprobantes', ['tenant_id', 'asociado_id']],
    ['comprobantes_fecha_idx', 'comprobantes', ['tenant_id', 'creado_el']],
    ['comprobante_items_comprobante_idx', 'comprobante_items', ['tenant_id', 'comprobante_id']],
    ['horas_comprobante_idx', 'horas', ['tenant_id', 'comprobante_id']],
    ['hitos_comprobante_idx', 'hitos', ['tenant_id', 'comprobante_id']],
  ];
  for (const [nombre, tabla, columnas] of indices) {
    await db.schema.createIndex(nombre).on(tabla).columns(columnas).execute();
  }

  for (const t of TABLAS) {
    await sql`alter table ${sql.table(t)} enable row level security`.execute(db);
    await sql`alter table ${sql.table(t)} force row level security`.execute(db);
    await sql`create policy aislamiento_tenant on ${sql.table(t)}
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`.execute(
      db,
    );
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const t of ['horas', 'hitos']) {
    await sql`alter table ${sql.table(t)} drop column comprobante_id`.execute(db);
  }
  for (const t of [...TABLAS].reverse()) {
    await db.schema.dropTable(t).execute();
  }
  await sql`drop function comprobante_inmutable()`.execute(db);
  await sql`drop function comprobante_item_inmutable()`.execute(db);
  await sql`alter table clientes drop constraint clientes_condicion_iva_check`.execute(db);
  await sql`alter table clientes add constraint clientes_condicion_iva_check check (condicion_iva in
    ('responsable_inscripto', 'monotributo', 'exento', 'consumidor_final'))`.execute(db);
}
