import { sql, type Kysely } from 'kysely';

/**
 * Puesta en marcha, clientes, presupuestos, proyectos y horas (procesos P0, P1 y P2).
 *
 * Todas las tablas llevan `tenant_id` con RLS (ENABLE + FORCE y `aislamiento_tenant`, como en
 * 0002). Las referencias entre tablas de negocio son claves foráneas compuestas
 * `(tenant_id, x_id) → (tenant_id, id)`: el chequeo de una FK no pasa por el RLS, así que una FK
 * simple dejaría apuntar a un cliente o proyecto de otra cuenta con solo conocer su id.
 */
const TABLAS = [
  'empresas',
  'servicios',
  'clientes',
  'presupuestos',
  'presupuesto_items',
  'proyectos',
  'proyecto_miembros',
  'tareas',
  'hitos',
  'horas',
  'cronometros',
] as const;

const TIPOS_FACTURACION = sql`('horas', 'hitos', 'cerrado', 'abono')`;

export async function up(db: Kysely<unknown>): Promise<void> {
  const tenant = (t: string) =>
    db.schema
      .createTable(t)
      .addColumn('tenant_id', 'uuid', (c) =>
        c.notNull().references('tenants.id').onDelete('cascade'),
      );

  // Destino de las FK compuestas que apuntan a un usuario.
  await db.schema
    .alterTable('usuarios')
    .addUniqueConstraint('usuarios_tenant_id_key', ['tenant_id', 'id'])
    .execute();

  // P0: datos de la empresa (uno por cuenta). La condición frente al IVA decide las letras.
  await db.schema
    .createTable('empresas')
    .addColumn('tenant_id', 'uuid', (c) =>
      c.primaryKey().references('tenants.id').onDelete('cascade'),
    )
    .addColumn('razon_social', 'text', (c) => c.notNull())
    .addColumn('cuit', 'text', (c) => c.check(sql`cuit ~ '^[0-9]{11}$'`))
    .addColumn('domicilio', 'text')
    .addColumn('condicion_iva', 'text', (c) =>
      c.check(sql`condicion_iva in ('monotributo', 'responsable_inscripto')`),
    )
    .addColumn('actualizado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  // P0: tarifas por hora y servicios; las tareas sugeridas arman la plantilla del proyecto.
  await tenant('servicios')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('nombre', 'text', (c) => c.notNull())
    .addColumn('tarifa_hora', 'numeric(14, 2)', (c) => c.notNull().check(sql`tarifa_hora >= 0`))
    .addColumn('tareas_sugeridas', sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'`))
    .addColumn('activo', 'boolean', (c) => c.notNull().defaultTo(true))
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('servicios_tenant_id_key', ['tenant_id', 'id'])
    .execute();

  await tenant('clientes')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('nombre', 'text', (c) => c.notNull())
    .addColumn('cuit', 'text', (c) => c.check(sql`cuit ~ '^[0-9]{11}$'`))
    .addColumn('condicion_iva', 'text', (c) =>
      c
        .notNull()
        .defaultTo('consumidor_final')
        .check(
          sql`condicion_iva in ('responsable_inscripto', 'monotributo', 'exento', 'consumidor_final')`,
        ),
    )
    .addColumn('email', 'text')
    .addColumn('telefono', 'text')
    .addColumn('domicilio', 'text')
    .addColumn('origen', 'text', (c) =>
      c
        .notNull()
        .defaultTo('manual')
        .check(sql`origen in ('manual', 'csv', 'trebol')`),
    )
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('clientes_tenant_id_key', ['tenant_id', 'id'])
    .execute();
  // Un CUIT no se repite dentro de una cuenta (sí entre cuentas).
  await sql`create unique index clientes_tenant_cuit_key on clientes (tenant_id, cuit)
    where cuit is not null`.execute(db);

  await tenant('presupuestos')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('numero', 'integer', (c) => c.notNull())
    .addColumn('cliente_id', 'uuid', (c) => c.notNull())
    .addColumn('titulo', 'text', (c) => c.notNull())
    .addColumn('tipo_facturacion', 'text', (c) =>
      c.notNull().check(sql`tipo_facturacion in ${TIPOS_FACTURACION}`),
    )
    .addColumn('horas_estimadas', 'numeric(10, 2)', (c) => c.check(sql`horas_estimadas >= 0`))
    .addColumn('servicio_id', 'uuid')
    .addColumn('estado', 'text', (c) =>
      c
        .notNull()
        .defaultTo('borrador')
        .check(sql`estado in ('borrador', 'enviado', 'aceptado', 'rechazado')`),
    )
    .addColumn('valido_hasta', 'date')
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('presupuestos_tenant_id_key', ['tenant_id', 'id'])
    .addUniqueConstraint('presupuestos_tenant_numero_key', ['tenant_id', 'numero'])
    .addForeignKeyConstraint('presupuestos_cliente_fk', ['tenant_id', 'cliente_id'], 'clientes', [
      'tenant_id',
      'id',
    ])
    .addForeignKeyConstraint(
      'presupuestos_servicio_fk',
      ['tenant_id', 'servicio_id'],
      'servicios',
      ['tenant_id', 'id'],
    )
    .execute();

  await tenant('presupuesto_items')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('presupuesto_id', 'uuid', (c) => c.notNull())
    .addColumn('orden', 'integer', (c) => c.notNull())
    .addColumn('descripcion', 'text', (c) => c.notNull())
    .addColumn('cantidad', 'numeric(10, 2)', (c) => c.notNull().check(sql`cantidad > 0`))
    .addColumn('precio_unitario', 'numeric(14, 2)', (c) =>
      c.notNull().check(sql`precio_unitario >= 0`),
    )
    .addForeignKeyConstraint(
      'presupuesto_items_presupuesto_fk',
      ['tenant_id', 'presupuesto_id'],
      'presupuestos',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .execute();

  await tenant('proyectos')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('cliente_id', 'uuid', (c) => c.notNull())
    .addColumn('nombre', 'text', (c) => c.notNull())
    .addColumn('tipo_facturacion', 'text', (c) =>
      c.notNull().check(sql`tipo_facturacion in ${TIPOS_FACTURACION}`),
    )
    .addColumn('presupuesto_horas', 'numeric(10, 2)', (c) => c.check(sql`presupuesto_horas >= 0`))
    .addColumn('presupuesto_monto', 'numeric(14, 2)', (c) => c.check(sql`presupuesto_monto >= 0`))
    .addColumn('tarifa_hora', 'numeric(14, 2)', (c) => c.check(sql`tarifa_hora >= 0`))
    .addColumn('estado', 'text', (c) =>
      c
        .notNull()
        .defaultTo('activo')
        .check(sql`estado in ('activo', 'pausado', 'terminado')`),
    )
    .addColumn('origen', 'text', (c) =>
      c
        .notNull()
        .defaultTo('manual')
        .check(sql`origen in ('manual', 'presupuesto', 'trebol')`),
    )
    .addColumn('presupuesto_id', 'uuid')
    .addColumn('lider_id', 'uuid')
    .addColumn('fecha_inicio', 'date')
    .addColumn('fecha_fin', 'date')
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('proyectos_tenant_id_key', ['tenant_id', 'id'])
    .addCheckConstraint(
      'proyectos_fechas',
      sql`fecha_fin is null or fecha_inicio is null or fecha_fin >= fecha_inicio`,
    )
    .addForeignKeyConstraint('proyectos_cliente_fk', ['tenant_id', 'cliente_id'], 'clientes', [
      'tenant_id',
      'id',
    ])
    .addForeignKeyConstraint(
      'proyectos_presupuesto_fk',
      ['tenant_id', 'presupuesto_id'],
      'presupuestos',
      ['tenant_id', 'id'],
    )
    .addForeignKeyConstraint('proyectos_lider_fk', ['tenant_id', 'lider_id'], 'usuarios', [
      'tenant_id',
      'id',
    ])
    .execute();
  // Un presupuesto aceptado genera un solo proyecto.
  await sql`create unique index proyectos_presupuesto_key on proyectos (presupuesto_id)
    where presupuesto_id is not null`.execute(db);

  await tenant('proyecto_miembros')
    .addColumn('proyecto_id', 'uuid', (c) => c.notNull())
    .addColumn('usuario_id', 'uuid', (c) => c.notNull())
    // Tarifa de esa persona en ese proyecto (Empresas); si falta, la del proyecto.
    .addColumn('tarifa_hora', 'numeric(14, 2)', (c) => c.check(sql`tarifa_hora >= 0`))
    .addPrimaryKeyConstraint('proyecto_miembros_pk', ['proyecto_id', 'usuario_id'])
    .addForeignKeyConstraint(
      'proyecto_miembros_proyecto_fk',
      ['tenant_id', 'proyecto_id'],
      'proyectos',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .addForeignKeyConstraint(
      'proyecto_miembros_usuario_fk',
      ['tenant_id', 'usuario_id'],
      'usuarios',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .execute();

  await tenant('tareas')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('proyecto_id', 'uuid', (c) => c.notNull())
    .addColumn('nombre', 'text', (c) => c.notNull())
    .addColumn('horas_estimadas', 'numeric(10, 2)', (c) => c.check(sql`horas_estimadas >= 0`))
    .addColumn('hecha', 'boolean', (c) => c.notNull().defaultTo(false))
    .addColumn('orden', 'integer', (c) => c.notNull())
    .addUniqueConstraint('tareas_tenant_id_key', ['tenant_id', 'id'])
    .addForeignKeyConstraint(
      'tareas_proyecto_fk',
      ['tenant_id', 'proyecto_id'],
      'proyectos',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .execute();

  await tenant('hitos')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('proyecto_id', 'uuid', (c) => c.notNull())
    .addColumn('nombre', 'text', (c) => c.notNull())
    .addColumn('monto', 'numeric(14, 2)', (c) => c.notNull().check(sql`monto >= 0`))
    .addColumn('fecha', 'date')
    .addColumn('estado', 'text', (c) =>
      c
        .notNull()
        .defaultTo('pendiente')
        .check(sql`estado in ('pendiente', 'cumplido', 'facturado')`),
    )
    .addForeignKeyConstraint(
      'hitos_proyecto_fk',
      ['tenant_id', 'proyecto_id'],
      'proyectos',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .execute();

  // P2: cada fila es un registro de horas de una persona en un día.
  await tenant('horas')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('usuario_id', 'uuid', (c) => c.notNull())
    .addColumn('proyecto_id', 'uuid', (c) => c.notNull())
    .addColumn('tarea_id', 'uuid')
    .addColumn('fecha', 'date', (c) => c.notNull())
    .addColumn('minutos', 'integer', (c) => c.notNull().check(sql`minutos between 1 and 1440`))
    .addColumn('descripcion', 'text', (c) => c.notNull())
    .addColumn('facturable', 'boolean', (c) => c.notNull().defaultTo(true))
    // Tarifa al momento de cargarla: si después cambia, lo ya trabajado no se recalcula.
    .addColumn('tarifa_hora', 'numeric(14, 2)', (c) => c.notNull().defaultTo(0))
    .addColumn('estado', 'text', (c) =>
      c
        .notNull()
        .defaultTo('borrador')
        .check(sql`estado in ('borrador', 'enviada', 'aprobada', 'rechazada')`),
    )
    .addColumn('aprobado_por', 'uuid')
    .addColumn('revisado_el', 'timestamptz')
    .addColumn('motivo_rechazo', 'text')
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addForeignKeyConstraint(
      'horas_usuario_fk',
      ['tenant_id', 'usuario_id'],
      'usuarios',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .addForeignKeyConstraint(
      'horas_proyecto_fk',
      ['tenant_id', 'proyecto_id'],
      'proyectos',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .addForeignKeyConstraint('horas_tarea_fk', ['tenant_id', 'tarea_id'], 'tareas', [
      'tenant_id',
      'id',
    ])
    .addForeignKeyConstraint('horas_aprobado_por_fk', ['tenant_id', 'aprobado_por'], 'usuarios', [
      'tenant_id',
      'id',
    ])
    .execute();

  // Un cronómetro prendido por persona; al pararlo se vuelve un registro de horas.
  await tenant('cronometros')
    .addColumn('usuario_id', 'uuid', (c) => c.primaryKey())
    .addColumn('proyecto_id', 'uuid', (c) => c.notNull())
    .addColumn('tarea_id', 'uuid')
    .addColumn('descripcion', 'text', (c) => c.notNull().defaultTo(''))
    .addColumn('facturable', 'boolean', (c) => c.notNull().defaultTo(true))
    .addColumn('iniciado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addForeignKeyConstraint(
      'cronometros_usuario_fk',
      ['tenant_id', 'usuario_id'],
      'usuarios',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .addForeignKeyConstraint(
      'cronometros_proyecto_fk',
      ['tenant_id', 'proyecto_id'],
      'proyectos',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .addForeignKeyConstraint(
      'cronometros_tarea_fk',
      ['tenant_id', 'tarea_id'],
      'tareas',
      ['tenant_id', 'id'],
      (fk) => fk.onDelete('cascade'),
    )
    .execute();

  // Índices de las consultas de cada pantalla y de las FK (Postgres no los crea solo).
  const indices: [string, string, string[]][] = [
    ['clientes_tenant_nombre_idx', 'clientes', ['tenant_id', 'nombre']],
    ['presupuestos_cliente_idx', 'presupuestos', ['tenant_id', 'cliente_id']],
    ['presupuesto_items_presupuesto_idx', 'presupuesto_items', ['tenant_id', 'presupuesto_id']],
    ['proyectos_cliente_idx', 'proyectos', ['tenant_id', 'cliente_id']],
    ['proyectos_lider_idx', 'proyectos', ['tenant_id', 'lider_id']],
    ['proyecto_miembros_usuario_idx', 'proyecto_miembros', ['tenant_id', 'usuario_id']],
    ['tareas_proyecto_idx', 'tareas', ['tenant_id', 'proyecto_id']],
    ['hitos_proyecto_idx', 'hitos', ['tenant_id', 'proyecto_id']],
    ['horas_usuario_fecha_idx', 'horas', ['tenant_id', 'usuario_id', 'fecha']],
    ['horas_proyecto_idx', 'horas', ['tenant_id', 'proyecto_id', 'estado']],
    ['horas_tarea_idx', 'horas', ['tenant_id', 'tarea_id']],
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
  for (const t of [...TABLAS].reverse()) {
    await db.schema.dropTable(t).execute();
  }
  await db.schema.alterTable('usuarios').dropConstraint('usuarios_tenant_id_key').execute();
}
