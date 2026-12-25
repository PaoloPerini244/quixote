import { sql, type Kysely } from 'kysely';

/**
 * Cobranzas (P4) y gastos (P5), con el mismo modelo que 0003 y 0004: `tenant_id` con RLS
 * (ENABLE + FORCE y `aislamiento_tenant`) y FK compuestas `(tenant_id, x_id)`.
 *
 * La cuenta corriente no se guarda: sale de los comprobantes emitidos menos las imputaciones de
 * los recibos. Los archivos (comprobantes de gastos) van al almacenamiento de Neon cuando está
 * configurado (`clave`) o, si no, dentro de la base (`contenido`).
 */
const TABLAS = ['contadores', 'archivos', 'cobros', 'imputaciones', 'recordatorios', 'gastos'];

export async function up(db: Kysely<unknown>): Promise<void> {
  const tenant = (t: string) =>
    db.schema
      .createTable(t)
      .addColumn('tenant_id', 'uuid', (c) =>
        c.notNull().references('tenants.id').onDelete('cascade'),
      );

  // Numeraciones propias de cada cuenta (por ahora, la de los recibos).
  await tenant('contadores')
    .addColumn('clave', 'text', (c) => c.notNull())
    .addColumn('ultimo', 'integer', (c) => c.notNull().check(sql`ultimo >= 1`))
    .addPrimaryKeyConstraint('contadores_pk', ['tenant_id', 'clave'])
    .execute();

  await tenant('archivos')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('nombre', 'text', (c) => c.notNull())
    .addColumn('tipo', 'text', (c) => c.notNull())
    .addColumn('tamano', 'integer', (c) => c.notNull().check(sql`tamano > 0`))
    .addColumn('clave', 'text')
    .addColumn('contenido', 'bytea')
    .addColumn('creado_por', 'uuid')
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('archivos_tenant_id_key', ['tenant_id', 'id'])
    .addCheckConstraint('archivos_donde', sql`(clave is null) <> (contenido is null)`)
    .addForeignKeyConstraint('archivos_creado_por_fk', ['tenant_id', 'creado_por'], 'usuarios', [
      'tenant_id',
      'id',
    ])
    .execute();

  await tenant('cobros')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('numero', 'integer', (c) => c.notNull())
    .addColumn('cliente_id', 'uuid', (c) => c.notNull())
    .addColumn('fecha', 'date', (c) => c.notNull())
    .addColumn('medio', 'text', (c) =>
      c.notNull().check(sql`medio in ('transferencia', 'efectivo', 'cheque', 'tarjeta', 'otro')`),
    )
    .addColumn('referencia', 'text')
    .addColumn('importe', 'numeric(14, 2)', (c) => c.notNull().check(sql`importe >= 0`))
    .addColumn('retenciones', 'numeric(14, 2)', (c) =>
      c
        .notNull()
        .defaultTo(0)
        .check(sql`retenciones >= 0`),
    )
    .addColumn('anulado_el', 'timestamptz')
    .addColumn('creado_por', 'uuid')
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('cobros_tenant_id_key', ['tenant_id', 'id'])
    .addUniqueConstraint('cobros_numero_key', ['tenant_id', 'numero'])
    .addCheckConstraint('cobros_importe', sql`importe + retenciones > 0`)
    .addForeignKeyConstraint('cobros_cliente_fk', ['tenant_id', 'cliente_id'], 'clientes', [
      'tenant_id',
      'id',
    ])
    .addForeignKeyConstraint('cobros_creado_por_fk', ['tenant_id', 'creado_por'], 'usuarios', [
      'tenant_id',
      'id',
    ])
    .execute();

  await tenant('imputaciones')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('cobro_id', 'uuid', (c) => c.notNull())
    .addColumn('comprobante_id', 'uuid', (c) => c.notNull())
    .addColumn('importe', 'numeric(14, 2)', (c) => c.notNull().check(sql`importe > 0`))
    .addUniqueConstraint('imputaciones_cobro_comprobante_key', ['cobro_id', 'comprobante_id'])
    .addForeignKeyConstraint(
      'imputaciones_cobro_fk',
      ['tenant_id', 'cobro_id'],
      'cobros',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .addForeignKeyConstraint(
      'imputaciones_comprobante_fk',
      ['tenant_id', 'comprobante_id'],
      'comprobantes',
      ['tenant_id', 'id'],
    )
    .execute();

  await tenant('recordatorios')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('comprobante_id', 'uuid', (c) => c.notNull())
    .addColumn('etapa', 'text', (c) =>
      c.notNull().check(sql`etapa in ('antes', 'vencimiento', 'atraso_7', 'atraso_15')`),
    )
    .addColumn('enviado_a', 'text', (c) => c.notNull())
    .addColumn('enviado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('recordatorios_etapa_key', ['tenant_id', 'comprobante_id', 'etapa'])
    .addForeignKeyConstraint(
      'recordatorios_comprobante_fk',
      ['tenant_id', 'comprobante_id'],
      'comprobantes',
      ['tenant_id', 'id'],
    )
    .execute();

  await tenant('gastos')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('fecha', 'date', (c) => c.notNull())
    .addColumn('proveedor', 'text', (c) => c.notNull())
    .addColumn('cuit', 'text')
    .addColumn('descripcion', 'text', (c) => c.notNull())
    .addColumn('categoria', 'text', (c) =>
      c
        .notNull()
        .check(
          sql`categoria in ('software', 'viajes', 'comidas', 'equipamiento', 'servicios', 'oficina', 'otros')`,
        ),
    )
    .addColumn('moneda', 'text', (c) =>
      c
        .notNull()
        .defaultTo('ARS')
        .check(sql`moneda in ('ARS', 'USD')`),
    )
    .addColumn('neto', 'numeric(14, 2)', (c) => c.notNull().check(sql`neto >= 0`))
    .addColumn('iva', 'numeric(14, 2)', (c) =>
      c
        .notNull()
        .defaultTo(0)
        .check(sql`iva >= 0`),
    )
    .addColumn('total', 'numeric(14, 2)', (c) => c.generatedAlwaysAs(sql`neto + iva`).stored())
    .addColumn('proyecto_id', 'uuid')
    .addColumn('refacturable', 'boolean', (c) => c.notNull().defaultTo(false))
    .addColumn('comprobante_id', 'uuid')
    .addColumn('pagado_por', 'text', (c) =>
      c
        .notNull()
        .defaultTo('empresa')
        .check(sql`pagado_por in ('empresa', 'empleado')`),
    )
    .addColumn('usuario_id', 'uuid', (c) => c.notNull())
    .addColumn('estado', 'text', (c) =>
      c
        .notNull()
        .defaultTo('pendiente')
        .check(sql`estado in ('pendiente', 'aprobado', 'rechazado')`),
    )
    .addColumn('revisado_por', 'uuid')
    .addColumn('revisado_el', 'timestamptz')
    .addColumn('motivo_rechazo', 'text')
    .addColumn('reintegro', 'text', (c) =>
      c
        .notNull()
        .defaultTo('no_corresponde')
        .check(sql`reintegro in ('no_corresponde', 'pendiente', 'reintegrado')`),
    )
    .addColumn('reintegrado_el', 'timestamptz')
    .addColumn('archivo_id', 'uuid')
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('gastos_tenant_id_key', ['tenant_id', 'id'])
    .addCheckConstraint('gastos_monto', sql`neto + iva > 0`)
    .addCheckConstraint('gastos_refacturable', sql`not refacturable or proyecto_id is not null`)
    .addCheckConstraint(
      'gastos_reintegro',
      sql`(pagado_por = 'empleado') or reintegro = 'no_corresponde'`,
    )
    .addForeignKeyConstraint('gastos_proyecto_fk', ['tenant_id', 'proyecto_id'], 'proyectos', [
      'tenant_id',
      'id',
    ])
    .addForeignKeyConstraint('gastos_usuario_fk', ['tenant_id', 'usuario_id'], 'usuarios', [
      'tenant_id',
      'id',
    ])
    .addForeignKeyConstraint('gastos_revisado_por_fk', ['tenant_id', 'revisado_por'], 'usuarios', [
      'tenant_id',
      'id',
    ])
    .execute();

  // Al borrar un borrador de factura, sus gastos re-facturables vuelven a quedar libres (como las
  // horas); al borrar un archivo, el gasto queda sin comprobante.
  await sql`alter table gastos
    add constraint gastos_comprobante_fk foreign key (tenant_id, comprobante_id)
      references comprobantes (tenant_id, id) on delete set null (comprobante_id),
    add constraint gastos_archivo_fk foreign key (tenant_id, archivo_id)
      references archivos (tenant_id, id) on delete set null (archivo_id)`.execute(db);

  const indices: [string, string, string[]][] = [
    ['cobros_cliente_idx', 'cobros', ['tenant_id', 'cliente_id']],
    ['imputaciones_cobro_idx', 'imputaciones', ['tenant_id', 'cobro_id']],
    ['imputaciones_comprobante_idx', 'imputaciones', ['tenant_id', 'comprobante_id']],
    ['recordatorios_comprobante_idx', 'recordatorios', ['tenant_id', 'comprobante_id']],
    ['gastos_fecha_idx', 'gastos', ['tenant_id', 'fecha']],
    ['gastos_proyecto_idx', 'gastos', ['tenant_id', 'proyecto_id']],
    ['gastos_usuario_idx', 'gastos', ['tenant_id', 'usuario_id']],
    ['gastos_comprobante_idx', 'gastos', ['tenant_id', 'comprobante_id']],
    ['gastos_archivo_idx', 'gastos', ['tenant_id', 'archivo_id']],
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
  for (const t of ['gastos', 'recordatorios', 'imputaciones', 'cobros', 'archivos', 'contadores']) {
    await db.schema.dropTable(t).execute();
  }
}
