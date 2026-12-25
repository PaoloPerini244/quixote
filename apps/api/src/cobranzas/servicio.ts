import {
  ETAPA_NOMBRE,
  TIPO_COMPROBANTE_NOMBRE,
  antiguedad,
  cobroSchema,
  conSaldo,
  diasEntre,
  etapaPendiente,
  numeroComprobante,
  numeroRecibo,
  vencimiento,
  type Cobro,
  type ComprobanteConSaldo,
  type CuentaCorriente,
  type DeudaCliente,
  type EtapaRecordatorio,
  type Moneda,
  type ResumenCobranzas,
  aDolares,
} from '@quixote/shared';
import { sql } from 'kysely';
import type { Logger } from 'pino';
import type { z } from 'zod';
import { withTenant, type Db } from '../db/index.js';
import { AppError } from '../http/errors.js';
import { escaparHtml, type Mailer } from '../mail.js';
import type { Actor } from '../negocio/servicio.js';

const noExiste = (que: string) => new AppError(404, 'no_existe', `No existe ${que}.`);
const invalido = (mensaje: string) => new AppError(400, 'datos_invalidos', mensaje);
const redondear = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Fecha de hoy en la Argentina (la API corre en UTC). */
async function hoyAr(trx: Db): Promise<string> {
  const { rows } = await sql<{
    hoy: string;
  }>`select (now() at time zone 'America/Argentina/Buenos_Aires')::date as hoy`.execute(trx);
  return rows[0]?.hoy ?? new Date().toISOString().slice(0, 10);
}

type Emitido = ComprobanteConSaldo & {
  cliente: { id: string; nombre: string };
  imputado: number;
  /** Lo cobrado de más: una nota de crédito sobre una factura que ya estaba paga. */
  aFavor: number;
  ultimoCobro: string | null;
  enviado: boolean;
};

/** P4 · Cobranzas: cuenta corriente, recibos con imputaciones y recordatorios escalonados. */
export function createCobranzasService(db: Db, mailer: Mailer) {
  const enCuenta = <T>(a: Actor, fn: (trx: Db) => Promise<T>) => withTenant(db, a.tenantId, fn);

  /**
   * Facturas y notas de débito emitidas con su saldo: total − notas de crédito emitidas
   * asociadas − imputaciones de recibos no anulados. `ids` limita y bloquea esas filas.
   */
  async function emitidos(
    trx: Db,
    filtro: { clienteId?: string; ids?: string[] } = {},
  ): Promise<Emitido[]> {
    const hoy = await hoyAr(trx);
    const filas = await trx
      .selectFrom('comprobantes as c')
      .innerJoin('talonarios as t', 't.id', 'c.talonario_id')
      .innerJoin('clientes as cl', 'cl.id', 'c.cliente_id')
      .select([
        'c.id',
        'c.tipo',
        'c.letra',
        't.punto_venta',
        'c.numero',
        'c.fecha',
        'c.moneda',
        'c.total',
        'c.enviado_el',
        'cl.id as cliente_id',
        'cl.nombre as cliente',
      ])
      .select([
        sql<number>`coalesce((select sum(n.total) from comprobantes n
          where n.asociado_id = c.id and n.tipo = 'nota_credito' and n.estado = 'emitido'), 0)`.as(
          'creditos',
        ),
        sql<number>`coalesce((select sum(i.importe) from imputaciones i
          join cobros r on r.id = i.cobro_id
          where i.comprobante_id = c.id and r.anulado_el is null), 0)`.as('imputado'),
        sql<string | null>`(select max(r.fecha)::text from imputaciones i
          join cobros r on r.id = i.cobro_id
          where i.comprobante_id = c.id and r.anulado_el is null)`.as('ultimo_cobro'),
        sql<
          ComprobanteConSaldo['recordatorios'] | null
        >`(select json_agg(json_build_object('etapa', r.etapa,
          'enviadoEl', r.enviado_el) order by r.enviado_el) from recordatorios r
          where r.comprobante_id = c.id)`.as('recordatorios'),
      ])
      .where('c.estado', '=', 'emitido')
      .where('c.tipo', 'in', ['factura', 'nota_debito'])
      .$if(filtro.clienteId !== undefined, (q) =>
        q.where('c.cliente_id', '=', filtro.clienteId ?? ''),
      )
      .$if(filtro.ids !== undefined, (q) => q.where('c.id', 'in', filtro.ids ?? []))
      .orderBy('c.fecha')
      .orderBy('c.numero')
      .execute();
    return filas.map((f) => {
      const fecha = f.fecha ?? hoy;
      const vence = vencimiento(fecha);
      return {
        id: f.id,
        tipo: f.tipo,
        letra: f.letra,
        puntoVenta: f.punto_venta,
        numero: f.numero ?? 0,
        fecha,
        vencimiento: vence,
        moneda: f.moneda,
        total: f.total,
        saldo: Math.max(0, redondear(f.total - f.creditos - f.imputado)),
        diasAtraso: diasEntre(vence, hoy),
        recordatorios: f.recordatorios ?? [],
        cliente: { id: f.cliente_id, nombre: f.cliente },
        imputado: f.imputado,
        aFavor: Math.max(0, redondear(f.creditos + f.imputado - f.total)),
        ultimoCobro: f.ultimo_cobro,
        enviado: f.enviado_el !== null,
      };
    });
  }

  /** Por cliente y moneda: total de cada cobro no anulado menos lo imputado (a cuenta). */
  async function aCuentaPorCliente(
    trx: Db,
    clienteId?: string,
  ): Promise<Map<string, Record<Moneda, number>>> {
    const filas = await trx
      .selectFrom('cobros as r')
      .select([
        'r.cliente_id',
        'r.moneda',
        sql<number>`sum(r.importe + r.retenciones - coalesce((select sum(coalesce(i.importe_cobro, i.importe))
          from imputaciones i where i.cobro_id = r.id), 0))`.as('a_cuenta'),
      ])
      .where('r.anulado_el', 'is', null)
      .$if(clienteId !== undefined, (q) => q.where('r.cliente_id', '=', clienteId ?? ''))
      .groupBy(['r.cliente_id', 'r.moneda'])
      .execute();
    const mapa = new Map<string, Record<Moneda, number>>();
    for (const f of filas) {
      const c = mapa.get(f.cliente_id) ?? { ARS: 0, USD: 0 };
      c[f.moneda] = redondear(f.a_cuenta);
      mapa.set(f.cliente_id, c);
    }
    return mapa;
  }

  /** Lo facturado en dólares se suma aparte, nunca con los pesos. */
  function saldos(lista: Emitido[]) {
    const pesos = lista.filter((c) => c.moneda === 'ARS');
    const dolares = lista.filter((c) => c.moneda === 'USD');
    const sumar = (cs: Emitido[]) => redondear(cs.reduce((s, c) => s + c.saldo, 0));
    return {
      saldo: sumar(pesos),
      vencido: sumar(pesos.filter((c) => c.diasAtraso > 0)),
      saldoUsd: sumar(dolares),
      aFavor: redondear(pesos.reduce((s, c) => s + c.aFavor, 0)),
      aFavorUsd: redondear(dolares.reduce((s, c) => s + c.aFavor, 0)),
      tramos: antiguedad(pesos.filter((c) => c.saldo > 0)),
    };
  }

  /** Días promedio entre la emisión y el último cobro de lo ya cobrado del todo. */
  function diasPromedio(lista: Emitido[]): number | null {
    const cobrados = lista.filter((c) => c.saldo === 0 && c.ultimoCobro);
    if (cobrados.length === 0) return null;
    const dias = cobrados.reduce((s, c) => s + diasEntre(c.fecha, c.ultimoCobro ?? c.fecha), 0);
    return Math.round(dias / cobrados.length);
  }

  const sinRecordatorios = (c: Emitido): ComprobanteConSaldo => ({
    id: c.id,
    tipo: c.tipo,
    letra: c.letra,
    puntoVenta: c.puntoVenta,
    numero: c.numero,
    fecha: c.fecha,
    vencimiento: c.vencimiento,
    moneda: c.moneda,
    total: c.total,
    saldo: c.saldo,
    diasAtraso: c.diasAtraso,
    recordatorios: c.recordatorios,
  });

  async function destinoDemo(trx: Db): Promise<string> {
    const duenio = await trx
      .selectFrom('usuarios')
      .select('email')
      .where('rol', '=', 'duenio')
      .orderBy('creado_el')
      .executeTakeFirst();
    if (!duenio) throw invalido('La cuenta no tiene dueño a quien enviarle el mail.');
    return duenio.email;
  }

  /**
   * Anota el recordatorio y lo manda (en la demo, al dueño de la cuenta, como las facturas). El
   * mail va fuera de la transacción: si algo falla después, no se deshace la marca de uno que ya
   * salió, y no se manda de nuevo cada hora. Devuelve null si otro proceso ya lo tomó.
   */
  async function recordar(tenantId: string, c: Emitido, etapa: EtapaRecordatorio) {
    const titulo = `${TIPO_COMPROBANTE_NOMBRE[c.tipo]} ${c.letra} ${numeroComprobante(c.puntoVenta, c.numero)}`;
    const saldo = new Intl.NumberFormat('es-AR', { style: 'currency', currency: c.moneda }).format(
      c.saldo,
    );
    const cuando =
      c.diasAtraso < 0
        ? `vence el ${c.vencimiento}`
        : c.diasAtraso === 0
          ? 'vence hoy'
          : `venció el ${c.vencimiento} (${String(c.diasAtraso)} días de atraso)`;
    const aviso = 'En la demo este recordatorio te llega a vos en lugar de al cliente.';
    // La etapa se anota antes de mandar: si dos procesos corren a la vez, el único gana.
    const marca = await withTenant(db, tenantId, async (trx) =>
      trx
        .insertInto('recordatorios')
        .values({
          tenant_id: tenantId,
          comprobante_id: c.id,
          etapa,
          enviado_a: await destinoDemo(trx),
        })
        .onConflict((oc) => oc.columns(['tenant_id', 'comprobante_id', 'etapa']).doNothing())
        .returning(['id', 'enviado_a'])
        .executeTakeFirst(),
    );
    if (!marca) return null;
    const destino = marca.enviado_a;
    const mail = {
      to: destino,
      subject: `Recordatorio: ${titulo} ${cuando}`,
      text: `Hola ${c.cliente.nombre}:\n\nTe recordamos que la ${titulo} ${cuando}. Saldo pendiente: ${saldo}.\n\n${aviso}`,
      html: `<p>Hola ${escaparHtml(c.cliente.nombre)}:</p><p>Te recordamos que la <strong>${escaparHtml(titulo)}</strong> ${escaparHtml(cuando)}. Saldo pendiente: <strong>${escaparHtml(saldo)}</strong>.</p><p style="color:#6b7280;font-size:13px">${escaparHtml(aviso)} Etapa: ${escaparHtml(ETAPA_NOMBRE[etapa])}.</p>`,
    };
    try {
      await mailer.enviar(mail);
    } catch (err) {
      // No salió: se saca la marca para que se pueda reintentar.
      await withTenant(db, tenantId, (trx) =>
        trx.deleteFrom('recordatorios').where('id', '=', marca.id).execute(),
      );
      throw err;
    }
    return { etapa, enviadoA: destino };
  }

  return {
    async resumen(a: Actor): Promise<ResumenCobranzas> {
      return enCuenta(a, async (trx) => {
        const [lista, aCuenta] = await Promise.all([emitidos(trx), aCuentaPorCliente(trx)]);
        const porCliente = new Map<string, Emitido[]>();
        for (const c of lista) {
          porCliente.set(c.cliente.id, [...(porCliente.get(c.cliente.id) ?? []), c]);
        }
        const clientes: DeudaCliente[] = [...porCliente.values()]
          .map((cs) => {
            const { aFavor, aFavorUsd, ...totales } = saldos(cs);
            const cliente = cs[0]?.cliente ?? { id: '', nombre: '' };
            return {
              cliente,
              ...totales,
              aCuenta: redondear((aCuenta.get(cliente.id)?.ARS ?? 0) + aFavor),
              aCuentaUsd: redondear((aCuenta.get(cliente.id)?.USD ?? 0) + aFavorUsd),
              diasPromedioCobro: diasPromedio(cs),
            };
          })
          .filter((d) => d.saldo > 0 || d.saldoUsd > 0 || d.aCuenta > 0 || d.aCuentaUsd > 0)
          .sort((x, y) => y.vencido - x.vencido || y.saldo - x.saldo);
        const { saldo, vencido, saldoUsd, tramos } = saldos(lista);
        return {
          clientes,
          tramos,
          saldo,
          vencido,
          saldoUsd,
          facturado: redondear(
            lista.filter((c) => c.moneda === 'ARS').reduce((s, c) => s + c.total, 0),
          ),
          diasPromedioCobro: diasPromedio(lista),
        };
      });
    },

    async cuentaCorriente(a: Actor, clienteId: string): Promise<CuentaCorriente> {
      return enCuenta(a, async (trx) => {
        const cliente = await trx
          .selectFrom('clientes')
          .select(['id', 'nombre'])
          .where('id', '=', clienteId)
          .executeTakeFirst();
        if (!cliente) throw noExiste('el cliente');
        const [comprobantes, cobros, lista, aCuenta] = await Promise.all([
          trx
            .selectFrom('comprobantes as c')
            .innerJoin('talonarios as t', 't.id', 'c.talonario_id')
            .select([
              'c.id',
              'c.tipo',
              'c.letra',
              'c.numero',
              'c.fecha',
              'c.total',
              'c.moneda',
              't.punto_venta',
            ])
            .where('c.cliente_id', '=', clienteId)
            .where('c.estado', '=', 'emitido')
            .execute(),
          trx
            .selectFrom('cobros as r')
            .select(['r.id', 'r.numero', 'r.fecha', 'r.importe', 'r.retenciones', 'r.moneda'])
            // Lo que un recibo en pesos saldó de facturas en dólares: cuánto usó y cuánto saldó.
            .select([
              sql<number>`coalesce((select sum(i.importe_cobro) from imputaciones i
                where i.cobro_id = r.id), 0)`.as('pesos_a_dolares'),
              sql<number>`coalesce((select sum(i.importe) from imputaciones i
                where i.cobro_id = r.id and i.importe_cobro is not null), 0)`.as('dolares'),
            ])
            .where('r.cliente_id', '=', clienteId)
            .where('r.anulado_el', 'is', null)
            .execute(),
          emitidos(trx, { clienteId }),
          aCuentaPorCliente(trx, clienteId),
        ]);
        const movimientosEn = (moneda: Moneda) =>
          conSaldo([
            ...comprobantes
              .filter((c) => c.moneda === moneda)
              .map((c) => ({
                id: c.id,
                fecha: c.fecha ?? '',
                tipo: c.tipo,
                descripcion: `${TIPO_COMPROBANTE_NOMBRE[c.tipo]} ${c.letra} ${numeroComprobante(c.punto_venta, c.numero)}`,
                debe: c.tipo === 'nota_credito' ? 0 : c.total,
                haber: c.tipo === 'nota_credito' ? c.total : 0,
              })),
            ...cobros
              .map((r) => ({
                id: r.id,
                fecha: r.fecha,
                tipo: 'recibo' as const,
                descripcion: `Recibo ${numeroRecibo(r.numero)}`,
                debe: 0,
                haber: redondear(
                  r.moneda === moneda
                    ? r.importe + r.retenciones - r.pesos_a_dolares
                    : moneda === 'USD'
                      ? r.dolares
                      : 0,
                ),
              }))
              .filter((r) => r.haber > 0),
          ]);
        const { saldo, saldoUsd, aFavor, aFavorUsd } = saldos(lista);
        return {
          cliente,
          movimientos: movimientosEn('ARS'),
          movimientosUsd: movimientosEn('USD'),
          pendientes: lista.filter((c) => c.saldo > 0).map(sinRecordatorios),
          saldo,
          saldoUsd,
          aCuenta: redondear((aCuenta.get(clienteId)?.ARS ?? 0) + aFavor),
          aCuentaUsd: redondear((aCuenta.get(clienteId)?.USD ?? 0) + aFavorUsd),
        };
      });
    },

    async cobros(a: Actor, clienteId?: string): Promise<Cobro[]> {
      return enCuenta(a, async (trx) => {
        const filas = await trx
          .selectFrom('cobros as r')
          .innerJoin('clientes as cl', 'cl.id', 'r.cliente_id')
          .select([
            'r.id',
            'r.numero',
            'r.fecha',
            'r.medio',
            'r.referencia',
            'r.importe',
            'r.retenciones',
            'r.moneda',
            'r.tipo_cambio',
            'r.anulado_el',
            'cl.id as cliente_id',
            'cl.nombre as cliente',
          ])
          .$if(clienteId !== undefined, (q) => q.where('r.cliente_id', '=', clienteId ?? ''))
          .orderBy('r.numero', 'desc')
          .limit(500)
          .execute();
        const imputaciones = filas.length
          ? await trx
              .selectFrom('imputaciones as i')
              .innerJoin('comprobantes as c', 'c.id', 'i.comprobante_id')
              .innerJoin('talonarios as t', 't.id', 'c.talonario_id')
              .select([
                'i.cobro_id',
                'i.comprobante_id',
                'i.importe',
                'i.importe_cobro',
                'c.moneda',
                'c.tipo',
                'c.letra',
                'c.numero',
              ])
              .select('t.punto_venta')
              .where(
                'i.cobro_id',
                'in',
                filas.map((f) => f.id),
              )
              .execute()
          : [];
        return filas.map((f) => {
          const propias = imputaciones.filter((i) => i.cobro_id === f.id);
          return {
            id: f.id,
            numero: f.numero,
            cliente: { id: f.cliente_id, nombre: f.cliente },
            fecha: f.fecha,
            medio: f.medio,
            referencia: f.referencia,
            moneda: f.moneda,
            tipoCambio: f.tipo_cambio,
            importe: f.importe,
            retenciones: f.retenciones,
            imputado: redondear(propias.reduce((s, i) => s + (i.importe_cobro ?? i.importe), 0)),
            anulado: f.anulado_el !== null,
            imputaciones: propias.map((i) => ({
              comprobanteId: i.comprobante_id,
              comprobante: `${TIPO_COMPROBANTE_NOMBRE[i.tipo]} ${i.letra} ${numeroComprobante(i.punto_venta, i.numero)}`,
              moneda: i.moneda,
              importe: i.importe,
            })),
          };
        });
      });
    },

    /** Registra el cobro: numera el recibo y lo imputa sin pasarse del saldo de cada factura. */
    async registrarCobro(a: Actor, input: z.output<typeof cobroSchema>): Promise<{ id: string }> {
      return enCuenta(a, async (trx) => {
        const cliente = await trx
          .selectFrom('clientes')
          .select('id')
          .where('id', '=', input.clienteId)
          .executeTakeFirst();
        if (!cliente) throw invalido('El cliente no existe.');
        const ids = input.imputaciones.map((i) => i.comprobanteId);
        const imputaciones: { id: string; importe: number; importeCobro: number | null }[] = [];
        if (ids.length) {
          // Bloquea las facturas: dos cobros a la vez no pueden imputar el mismo saldo.
          await trx
            .selectFrom('comprobantes')
            .select('id')
            .where('id', 'in', ids)
            .forUpdate()
            .execute();
          const lista = await emitidos(trx, { ids });
          for (const imp of input.imputaciones) {
            const c = lista.find((x) => x.id === imp.comprobanteId);
            if (!c || c.cliente.id !== input.clienteId) {
              throw invalido('Solo se imputan facturas o notas de débito emitidas a este cliente.');
            }
            if (input.moneda === 'USD' && c.moneda === 'ARS') {
              throw invalido('Un cobro en dólares se imputa a facturas en dólares.');
            }
            // Pesos que pagan una factura en dólares: lo que se salda sale del tipo de cambio.
            const convierte = input.moneda !== c.moneda;
            if (convierte && !input.tipoCambio) {
              throw invalido('Para pagar en pesos una factura en dólares, poné el tipo de cambio.');
            }
            const importe =
              convierte && input.tipoCambio
                ? aDolares(imp.importe, input.tipoCambio)
                : redondear(imp.importe);
            const numero = numeroComprobante(c.puntoVenta, c.numero);
            if (importe <= 0) throw invalido(`Lo imputado a ${numero} no llega a un centavo.`);
            if (importe > c.saldo) throw invalido(`Lo imputado a ${numero} supera su saldo.`);
            imputaciones.push({
              id: c.id,
              importe,
              importeCobro: convierte ? redondear(imp.importe) : null,
            });
          }
        }
        const { ultimo } = await trx
          .insertInto('contadores')
          .values({ tenant_id: a.tenantId, clave: 'recibo', ultimo: 1 })
          .onConflict((oc) =>
            oc.columns(['tenant_id', 'clave']).doUpdateSet({
              ultimo: sql<number>`contadores.ultimo + 1`,
            }),
          )
          .returning('ultimo')
          .executeTakeFirstOrThrow();
        const { id } = await trx
          .insertInto('cobros')
          .values({
            tenant_id: a.tenantId,
            numero: ultimo,
            cliente_id: input.clienteId,
            fecha: input.fecha,
            medio: input.medio,
            referencia: input.referencia ?? null,
            importe: input.importe,
            retenciones: input.retenciones,
            moneda: input.moneda,
            // Solo se guarda si se usó para saldar dólares con pesos.
            tipo_cambio: imputaciones.some((i) => i.importeCobro !== null)
              ? (input.tipoCambio ?? null)
              : null,
            creado_por: a.usuarioId,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        if (imputaciones.length) {
          await trx
            .insertInto('imputaciones')
            .values(
              imputaciones.map((i) => ({
                tenant_id: a.tenantId,
                cobro_id: id,
                comprobante_id: i.id,
                importe: i.importe,
                importe_cobro: i.importeCobro,
              })),
            )
            .execute();
        }
        return { id };
      });
    },

    /** Anula el recibo: sus imputaciones dejan de contar y las facturas vuelven a deber. */
    async anularCobro(a: Actor, id: string): Promise<void> {
      await enCuenta(a, async (trx) => {
        // Bloquea el recibo: no se puede conciliar mientras se anula (ni al revés).
        await trx.selectFrom('cobros').select('id').where('id', '=', id).forUpdate().execute();
        const conciliado = await trx
          .selectFrom('conciliaciones')
          .select('id')
          .where('cobro_id', '=', id)
          .executeTakeFirst();
        if (conciliado) {
          throw new AppError(
            409,
            'cobro_conciliado',
            'El recibo está conciliado con el banco: desconcilialo en Finanzas antes de anularlo.',
          );
        }
        const r = await trx
          .updateTable('cobros')
          .set({ anulado_el: sql<Date>`now()` })
          .where('id', '=', id)
          .where('anulado_el', 'is', null)
          .returning('id')
          .executeTakeFirst();
        if (!r) throw noExiste('el recibo (o ya está anulado)');
      });
    },

    /** Saldos por cobrar con su vencimiento (para el flujo de fondos). */
    async porCobrar(a: Actor): Promise<{ vencimiento: string; moneda: Moneda; saldo: number }[]> {
      return enCuenta(a, async (trx) =>
        (await emitidos(trx))
          .filter((c) => c.saldo > 0)
          .map((c) => ({ vencimiento: c.vencimiento, moneda: c.moneda, saldo: c.saldo })),
      );
    },

    /** Recordatorio a mano de una factura: la etapa que corresponde hoy. */
    async recordatorio(a: Actor, comprobanteId: string) {
      const [c] = await enCuenta(a, (trx) => emitidos(trx, { ids: [comprobanteId] }));
      if (!c) throw noExiste('el comprobante');
      if (c.saldo === 0) throw new AppError(409, 'pagado', 'La factura ya está pagada.');
      const etapa = etapaPendiente(
        c.diasAtraso,
        c.recordatorios.map((r) => r.etapa),
      );
      const enviado = etapa && (await recordar(a.tenantId, c, etapa));
      if (!enviado) {
        throw new AppError(409, 'sin_recordatorio', 'Hoy no toca ningún recordatorio.');
      }
      return enviado;
    },

    /**
     * Recordatorios automáticos de una cuenta (P4 › Se automatiza): facturas con saldo que ya se
     * mandaron por mail y llegaron a una etapa nueva. Lo corre el proceso de cada hora. Si un mail
     * falla, los demás salen igual y ese se reintenta en la próxima pasada.
     */
    async recordatoriosAutomaticos(tenantId: string, logger?: Logger): Promise<number> {
      const lista = (await withTenant(db, tenantId, (trx) => emitidos(trx))).filter(
        (c) => c.saldo > 0 && c.enviado,
      );
      let enviados = 0;
      for (const c of lista) {
        const etapa = etapaPendiente(
          c.diasAtraso,
          c.recordatorios.map((r) => r.etapa),
        );
        if (!etapa) continue;
        try {
          if (await recordar(tenantId, c, etapa)) enviados++;
        } catch (err) {
          logger?.error({ err, tenantId, comprobanteId: c.id }, 'No salió el recordatorio');
        }
      }
      return enviados;
    },

    /** Todas las cuentas; un error en una no frena a las demás. */
    async recordarTodas(logger: Logger): Promise<number> {
      const tenants = await db.selectFrom('tenants').select('id').execute();
      let total = 0;
      for (const t of tenants) {
        try {
          total += await this.recordatoriosAutomaticos(t.id, logger);
        } catch (err) {
          logger.error({ err, tenantId: t.id }, 'No se pudieron mandar los recordatorios');
        }
      }
      return total;
    },
  };
}

export type CobranzasService = ReturnType<typeof createCobranzasService>;
