import { sql, type Kysely } from 'kysely';

/**
 * Acceso a la demo, usuarios con rol y RLS por tenant.
 *
 * Roles de Postgres (decisión 0012, 🗄️ Bases de datos › 30): las migraciones corren con el rol
 * dueño de las tablas; la API trabaja como `quixote_app` (sin DDL) y el servicio de IA como
 * `quixote_lectura` (solo SELECT). Son roles sin login: el usuario con el que se conecta cada uno
 * se hace miembro (`GRANT quixote_app TO <usuario>`). Las tablas de negocio llevan `tenant_id`,
 * RLS con FORCE y la política `aislamiento_tenant`, que lee `app.tenant_id` de la transacción.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    do $$ begin
      if not exists (select from pg_roles where rolname = 'quixote_app') then
        create role quixote_app nologin;
      end if;
      if not exists (select from pg_roles where rolname = 'quixote_lectura') then
        create role quixote_lectura nologin;
      end if;
    end $$`.execute(db);
  // El dueño puede pasar a quixote_app (`set local role`) para que el RLS lo alcance también en
  // el CI, donde la conexión es de un superusuario.
  await sql`grant quixote_app, quixote_lectura to current_user with set true`.execute(db);
  await sql`grant usage on schema public to quixote_app, quixote_lectura`.execute(db);
  await sql`alter default privileges in schema public
    grant select, insert, update, delete on tables to quixote_app`.execute(db);
  await sql`alter default privileges in schema public
    grant select on tables to quixote_lectura`.execute(db);
  await sql`grant select, insert, update, delete on tenants to quixote_app`.execute(db);
  await sql`grant select on tenants to quixote_lectura`.execute(db);

  // Cuenta de ejemplo de un invitado: se borra (con todo lo suyo, en cascada) al vencer.
  await db.schema.alterTable('tenants').addColumn('demo_vence_el', 'timestamptz').execute();

  await db.schema
    .createTable('pedidos_acceso')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('nombre', 'text', (c) => c.notNull())
    .addColumn('email', 'text', (c) => c.notNull())
    .addColumn('empresa', 'text')
    .addColumn('mensaje', 'text')
    // HMAC de la IP con SESSION_SECRET: alcanza para el tope por día sin guardar la IP.
    .addColumn('ip_hash', 'text', (c) => c.notNull())
    .addColumn('estado', 'text', (c) =>
      c
        .notNull()
        .defaultTo('pendiente')
        .check(sql`estado in ('pendiente', 'aprobado', 'rechazado')`),
    )
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('pedidos_acceso_ip_idx')
    .on('pedidos_acceso')
    .columns(['ip_hash', 'creado_el'])
    .execute();

  await db.schema
    .createTable('invitaciones')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('pedido_id', 'uuid', (c) =>
      c.notNull().references('pedidos_acceso.id').onDelete('cascade'),
    )
    // Solo el hash del token: el enlace se muestra una vez, al aprobar.
    .addColumn('token_hash', 'text', (c) => c.notNull().unique())
    .addColumn('vence_el', 'timestamptz', (c) => c.notNull())
    .addColumn('usada_el', 'timestamptz')
    .addColumn('revocada_el', 'timestamptz')
    .addColumn('tenant_id', 'uuid', (c) => c.references('tenants.id').onDelete('set null'))
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('invitaciones_pedido_idx')
    .on('invitaciones')
    .column('pedido_id')
    .execute();

  await db.schema
    .createTable('usuarios')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('tenant_id', 'uuid', (c) => c.notNull().references('tenants.id').onDelete('cascade'))
    .addColumn('nombre', 'text', (c) => c.notNull())
    .addColumn('email', 'text', (c) => c.notNull())
    .addColumn('rol', 'text', (c) =>
      c
        .notNull()
        .check(
          sql`rol in ('duenio', 'administrador', 'finanzas', 'lider', 'miembro', 'compras', 'contador', 'lectura')`,
        ),
    )
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('usuarios_tenant_email_key', ['tenant_id', 'email'])
    .execute();

  await db.schema
    .createTable('sesiones')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('token_hash', 'text', (c) => c.notNull().unique())
    .addColumn('tipo', 'text', (c) => c.notNull().check(sql`tipo in ('admin', 'invitado')`))
    .addColumn('tenant_id', 'uuid', (c) => c.references('tenants.id').onDelete('cascade'))
    .addColumn('usuario_id', 'uuid', (c) => c.references('usuarios.id').onDelete('cascade'))
    .addColumn('viendo_como_id', 'uuid', (c) => c.references('usuarios.id').onDelete('set null'))
    .addColumn('vence_el', 'timestamptz', (c) => c.notNull())
    .addColumn('creado_el', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'sesiones_invitado_con_usuario',
      sql`tipo = 'admin' or (tenant_id is not null and usuario_id is not null)`,
    )
    .execute();

  await sql`alter table usuarios enable row level security`.execute(db);
  await sql`alter table usuarios force row level security`.execute(db);
  // `nullif`: al terminar una transacción con set_config local, la variable queda en ''.
  await sql`create policy aislamiento_tenant on usuarios
    using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('sesiones').execute();
  await db.schema.dropTable('usuarios').execute();
  await db.schema.dropTable('invitaciones').execute();
  await db.schema.dropTable('pedidos_acceso').execute();
  await db.schema.alterTable('tenants').dropColumn('demo_vence_el').execute();
  await sql`revoke all on tenants from quixote_app, quixote_lectura`.execute(db);
  await sql`alter default privileges in schema public
    revoke select, insert, update, delete on tables from quixote_app`.execute(db);
  await sql`alter default privileges in schema public
    revoke select on tables from quixote_lectura`.execute(db);
  await sql`revoke usage on schema public from quixote_app, quixote_lectura`.execute(db);
}
