import { sql, type Kysely } from 'kysely';

/**
 * Finanzas y conciliación (P6), con el mismo modelo que 0003 a 0005: `tenant_id` con RLS
 * (ENABLE + FORCE y `aislamiento_tenant`) y FK compuestas `(tenant_id, x_id)`.
 *
 * El saldo de una cuenta no se guarda: es el saldo inicial más sus movimientos. Cada movimiento
 * conciliado tiene una o varias parejas (cobros o gastos, que pueden ser reintegros), y cada
 * cobro o gasto se concilia una sola vez.
 */
const TABLAS = ['cuentas_fondos', 'extractos', 'movimientos', 'conciliaciones'];

export async function up(db: Kysely<unknown>): Promise<void> {
  const tenant = (t: string) =>
    db.schema
      .createTable(t)
      .addColumn('tenant_id', 'uuid', (c) =>
        c.notNull().references('tenants.id').onDelete('cascade'),
      );

  await tenant('cuentas_fondos')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('nombre', 'text', (c) => c.notNull())
    .addColumn('tipo', 'text', (c) => c.notNull().check(sql`tipo in ('banco', 'caja')`))
    .addColumn('banco', 'text')
    .addColumn('numero', 'text')
    .addColumn('moneda', 'text', (c) =>
      c
        .notNull()
        .defaultTo('ARS')
        .check(sql`moneda in ('ARS', 'USD')`),
    )
    .addColumn('saldo_inicial', 'numeric(14, 2)', (c) => c.notNull().defaultTo(0))
    .addColumn('fecha_saldo', 'date', (c) => c.notNull())
    .addColumn('activa', 'boolean', (c) => c.notNull().defaultTo(true))
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('cuentas_fondos_tenant_id_key', ['tenant_id', 'id'])
    .addUniqueConstraint('cuentas_fondos_nombre_key', ['tenant_id', 'nombre'])
    .execute();

  await tenant('extractos')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('cuenta_id', 'uuid', (c) => c.notNull())
    .addColumn('archivo_id', 'uuid')
    .addColumn('nombre', 'text', (c) => c.notNull())
    .addColumn('formato', 'text', (c) => c.notNull().check(sql`formato in ('csv', 'ofx')`))
    .addColumn('desde', 'date')
    .addColumn('hasta', 'date')
    .addColumn('nuevos', 'integer', (c) => c.notNull().check(sql`nuevos >= 0`))
    .addColumn('repetidos', 'integer', (c) => c.notNull().check(sql`repetidos >= 0`))
    .addColumn('creado_por', 'uuid')
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('extractos_tenant_id_key', ['tenant_id', 'id'])
    .addForeignKeyConstraint(
      'extractos_cuenta_fk',
      ['tenant_id', 'cuenta_id'],
      'cuentas_fondos',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .addForeignKeyConstraint('extractos_creado_por_fk', ['tenant_id', 'creado_por'], 'usuarios', [
      'tenant_id',
      'id',
    ])
    .execute();

  await tenant('movimientos')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('cuenta_id', 'uuid', (c) => c.notNull())
    .addColumn('extracto_id', 'uuid')
    .addColumn('fecha', 'date', (c) => c.notNull())
    .addColumn('descripcion', 'text', (c) => c.notNull())
    .addColumn('referencia', 'text')
    .addColumn('importe', 'numeric(14, 2)', (c) => c.notNull().check(sql`importe <> 0`))
    .addColumn('huella', 'text')
    .addColumn('estado', 'text', (c) =>
      c
        .notNull()
        .defaultTo('pendiente')
        .check(sql`estado in ('pendiente', 'conciliado', 'explicado')`),
    )
    .addColumn('concepto', 'text', (c) =>
      c.check(
        sql`concepto in ('comision', 'impuesto', 'interes', 'transferencia', 'cobro_sin_registrar', 'otro')`,
      ),
    )
    .addColumn('nota', 'text')
    .addColumn('automatico', 'boolean', (c) => c.notNull().defaultTo(false))
    .addColumn('conciliado_por', 'uuid')
    .addColumn('conciliado_el', 'timestamptz')
    .addColumn('creado_por', 'uuid')
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('movimientos_tenant_id_key', ['tenant_id', 'id'])
    // Subir dos veces el mismo extracto no duplica movimientos.
    .addUniqueConstraint('movimientos_huella_key', ['tenant_id', 'cuenta_id', 'huella'])
    .addCheckConstraint(
      'movimientos_explicado',
      sql`(estado = 'explicado') = (concepto is not null)`,
    )
    .addForeignKeyConstraint(
      'movimientos_cuenta_fk',
      ['tenant_id', 'cuenta_id'],
      'cuentas_fondos',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .addForeignKeyConstraint(
      'movimientos_conciliado_por_fk',
      ['tenant_id', 'conciliado_por'],
      'usuarios',
      ['tenant_id', 'id'],
    )
    .addForeignKeyConstraint('movimientos_creado_por_fk', ['tenant_id', 'creado_por'], 'usuarios', [
      'tenant_id',
      'id',
    ])
    .execute();

  await tenant('conciliaciones')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('movimiento_id', 'uuid', (c) => c.notNull())
    .addColumn('cobro_id', 'uuid')
    .addColumn('gasto_id', 'uuid')
    .addColumn('importe', 'numeric(14, 2)', (c) => c.notNull())
    .addCheckConstraint('conciliaciones_una', sql`(cobro_id is null) <> (gasto_id is null)`)
    .addForeignKeyConstraint(
      'conciliaciones_movimiento_fk',
      ['tenant_id', 'movimiento_id'],
      'movimientos',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .addForeignKeyConstraint('conciliaciones_cobro_fk', ['tenant_id', 'cobro_id'], 'cobros', [
      'tenant_id',
      'id',
    ])
    .addForeignKeyConstraint('conciliaciones_gasto_fk', ['tenant_id', 'gasto_id'], 'gastos', [
      'tenant_id',
      'id',
    ])
    .execute();

  // Al borrar un extracto, sus movimientos quedan como cargados a mano; al borrar el archivo, el
  // extracto queda sin él.
  await sql`alter table movimientos
    add constraint movimientos_extracto_fk foreign key (tenant_id, extracto_id)
      references extractos (tenant_id, id) on delete set null (extracto_id)`.execute(db);
  await sql`alter table extractos
    add constraint extractos_archivo_fk foreign key (tenant_id, archivo_id)
      references archivos (tenant_id, id) on delete set null (archivo_id)`.execute(db);

  // Cada cobro o gasto se concilia con un solo movimiento.
  await sql`create unique index conciliaciones_cobro_key on conciliaciones (tenant_id, cobro_id)
    where cobro_id is not null`.execute(db);
  await sql`create unique index conciliaciones_gasto_key on conciliaciones (tenant_id, gasto_id)
    where gasto_id is not null`.execute(db);

  const indices: [string, string, string[]][] = [
    ['extractos_cuenta_idx', 'extractos', ['tenant_id', 'cuenta_id']],
    ['extractos_archivo_idx', 'extractos', ['tenant_id', 'archivo_id']],
    ['movimientos_cuenta_fecha_idx', 'movimientos', ['tenant_id', 'cuenta_id', 'fecha']],
    ['movimientos_extracto_idx', 'movimientos', ['tenant_id', 'extracto_id']],
    ['conciliaciones_movimiento_idx', 'conciliaciones', ['tenant_id', 'movimiento_id']],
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
  for (const t of ['conciliaciones', 'movimientos', 'extractos', 'cuentas_fondos']) {
    await db.schema.dropTable(t).execute();
  }
}
