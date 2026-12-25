import { sql, type Kysely } from 'kysely';

/**
 * Cobros en dólares y gastos por cuenta del cliente.
 *
 * - **`cobros.moneda`:** en qué moneda pagó el cliente. `tipo_cambio` son los pesos por dólar que se
 *   pactaron, cuando pagó en pesos facturas en dólares.
 * - **`imputaciones.importe`** sigue siendo lo que se salda, en la moneda de la factura.
 *   `importe_cobro` es lo que eso usó del recibo, y va solo si el recibo es en otra moneda.
 * - **`gastos.refacturar_como`:** `servicio` (se factura con IVA del 21 %) o `cuenta_cliente` (se
 *   devuelve lo pagado, sin IVA).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('cobros')
    .addColumn('moneda', 'text', (c) =>
      c
        .notNull()
        .defaultTo('ARS')
        .check(sql`moneda in ('ARS', 'USD')`),
    )
    .addColumn('tipo_cambio', 'numeric(14, 4)', (c) => c.check(sql`tipo_cambio > 0`))
    .execute();
  await db.schema
    .alterTable('cobros')
    .addCheckConstraint('cobros_tipo_cambio', sql`tipo_cambio is null or moneda = 'ARS'`)
    .execute();
  await db.schema
    .alterTable('imputaciones')
    .addColumn('importe_cobro', 'numeric(14, 2)', (c) => c.check(sql`importe_cobro > 0`))
    .execute();
  await db.schema
    .alterTable('gastos')
    .addColumn('refacturar_como', 'text', (c) =>
      c
        .notNull()
        .defaultTo('servicio')
        .check(sql`refacturar_como in ('servicio', 'cuenta_cliente')`),
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('gastos').dropColumn('refacturar_como').execute();
  await db.schema.alterTable('imputaciones').dropColumn('importe_cobro').execute();
  await db.schema.alterTable('cobros').dropConstraint('cobros_tipo_cambio').execute();
  await db.schema.alterTable('cobros').dropColumn('tipo_cambio').dropColumn('moneda').execute();
}
