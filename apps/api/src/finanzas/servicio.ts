import {
  ARCHIVO_MAX_BYTES,
  DIAS_PAREO,
  conciliarSchema,
  cuentaFondosSchema,
  explicarSchema,
  gastoDesdeMovimientoSchema,
  leerExtracto,
  movimientoManualSchema,
  parearExacto,
  proyectarFlujo,
  sumarDias,
  type Candidato,
  type ConciliacionCuenta,
  type CuentaFondos,
  type Extracto,
  type FlujoFondos,
  type Moneda,
  type MovimientoBanco,
} from '@quixote/shared';
import { sql } from 'kysely';
import type { z } from 'zod';
import { guardarArchivo, nombreSeguro, type AlmacenObjetos } from '../archivos.js';
import type { CobranzasService } from '../cobranzas/servicio.js';
import { withTenant, type Db } from '../db/index.js';
import { AppError } from '../http/errors.js';
import type { Actor } from '../negocio/servicio.js';

const noExiste = (que: string) => new AppError(404, 'no_existe', `No existe ${que}.`);
const invalido = (mensaje: string) => new AppError(400, 'datos_invalidos', mensaje);
const esDuplicado = (err: unknown) => (err as { code?: string } | null)?.code === '23505';
const cents = (n: number) => Math.round(n * 100);
const redondear = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const pesos = (n: number) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(n);

/** Días alrededor del movimiento en los que se buscan parejas para elegir a mano. */
const DIAS_CANDIDATOS = 30;

async function hoyAr(trx: Db): Promise<string> {
  const { rows } = await sql<{
    hoy: string;
  }>`select (now() at time zone 'America/Argentina/Buenos_Aires')::date::text as hoy`.execute(trx);
  return rows[0]?.hoy ?? new Date().toISOString().slice(0, 10);
}

/** Texto de un extracto: UTF-8 si es válido; si no, Latin-1 (lo que exportan muchos bancos). */
function decodificar(contenido: Buffer): string | null {
  if (contenido.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(contenido);
  } catch {
    return contenido.toString('latin1');
  }
}

/** P6 · Bancos y cajas, extractos, conciliación con cobros y gastos, y flujo de fondos. */
export function createFinanzasService(
  db: Db,
  almacen: AlmacenObjetos | null,
  cobranzas: Pick<CobranzasService, 'porCobrar'>,
) {
  const enCuenta = <T>(a: Actor, fn: (trx: Db) => Promise<T>) => withTenant(db, a.tenantId, fn);

  function consultaCuentas(trx: Db) {
    return trx
      .selectFrom('cuentas_fondos as c')
      .selectAll('c')
      .select([
        sql<number>`c.saldo_inicial + coalesce((select sum(m.importe) from movimientos m
          where m.cuenta_id = c.id), 0)`.as('saldo'),
        sql<number>`(select count(*)::int from movimientos m
          where m.cuenta_id = c.id and m.estado = 'pendiente')`.as('pendientes'),
        sql<
          string | null
        >`(select max(m.fecha)::text from movimientos m where m.cuenta_id = c.id)`.as('ultimo'),
      ]);
  }

  type FilaCuenta = Awaited<
    ReturnType<ReturnType<typeof consultaCuentas>['executeTakeFirstOrThrow']>
  >;

  const aCuenta = (f: FilaCuenta): CuentaFondos => ({
    id: f.id,
    nombre: f.nombre,
    tipo: f.tipo,
    banco: f.banco,
    numero: f.numero,
    moneda: f.moneda,
    saldoInicial: f.saldo_inicial,
    fechaSaldo: f.fecha_saldo,
    activa: f.activa,
    saldo: redondear(f.saldo),
    pendientes: f.pendientes,
    ultimoMovimiento: f.ultimo,
  });

  async function cuenta(trx: Db, id: string): Promise<FilaCuenta> {
    const f = await consultaCuentas(trx).where('c.id', '=', id).executeTakeFirst();
    if (!f) throw noExiste('la cuenta');
    return f;
  }

  /**
   * Cobros, gastos y reintegros que todavía no están conciliados, con su signo: el cobro entra
   * (positivo) y el gasto o el reintegro salen (negativo). Solo los de la moneda de la cuenta.
   */
  async function candidatos(
    trx: Db,
    moneda: Moneda,
    filtro: { desde: string; hasta: string } | { cobros: string[]; gastos: string[] },
  ): Promise<Candidato[]> {
    const porIds = 'cobros' in filtro;
    const cobros = porIds ? filtro.cobros : [];
    const gastos = porIds ? filtro.gastos : [];
    const { rows } = await sql<Candidato>`select * from (
      select 'cobro' as tipo, r.id, r.fecha::text as fecha, r.importe::float8 as importe,
        'R-' || lpad(r.numero::text, 8, '0') || ' · ' || cl.nombre as descripcion
      from cobros r join clientes cl on cl.id = r.cliente_id
      where r.moneda = ${moneda} and r.anulado_el is null
        and not exists (select 1 from conciliaciones x where x.cobro_id = r.id)
        and (${porIds}::boolean = false or r.id = any(${cobros}::uuid[]))
      union all
      select case when g.pagado_por = 'empleado' then 'reintegro' else 'gasto' end, g.id,
        (case when g.pagado_por = 'empleado'
          then (g.reintegrado_el at time zone 'America/Argentina/Buenos_Aires')::date
          else g.fecha end)::text,
        (-g.total)::float8,
        case when g.pagado_por = 'empleado' then 'Reintegro a ' || u.nombre || ' · ' || g.proveedor
          else g.proveedor || ' · ' || g.descripcion end
      from gastos g join usuarios u on u.id = g.usuario_id
      where g.moneda = ${moneda} and g.estado = 'aprobado'
        and (g.pagado_por = 'empresa' or g.reintegro = 'reintegrado')
        and not exists (select 1 from conciliaciones x where x.gasto_id = g.id)
        and (${porIds}::boolean = false or g.id = any(${gastos}::uuid[]))
    ) c
    where ${porIds}::boolean or c.fecha between ${porIds ? '' : filtro.desde} and ${porIds ? '' : filtro.hasta}
    order by c.fecha, c.descripcion`.execute(trx);
    return rows;
  }

  function consultaMovimientos(trx: Db) {
    return trx
      .selectFrom('movimientos as m')
      .selectAll('m')
      .select(
        sql<Candidato[] | null>`(select json_agg(json_build_object(
          'tipo', case when x.cobro_id is not null then 'cobro'
            when g.pagado_por = 'empleado' then 'reintegro' else 'gasto' end,
          'id', coalesce(x.cobro_id, x.gasto_id),
          'fecha', coalesce(r.fecha, g.fecha)::text,
          'importe', x.importe,
          'descripcion', coalesce('R-' || lpad(r.numero::text, 8, '0') || ' · ' || cl.nombre,
            g.proveedor || ' · ' || g.descripcion)))
          from conciliaciones x
          left join cobros r on r.id = x.cobro_id
          left join clientes cl on cl.id = r.cliente_id
          left join gastos g on g.id = x.gasto_id
          where x.movimiento_id = m.id)`.as('parejas'),
      );
  }

  type FilaMovimiento = Awaited<
    ReturnType<ReturnType<typeof consultaMovimientos>['executeTakeFirstOrThrow']>
  >;

  const aMovimiento = (
    f: FilaMovimiento,
    pareo?: { sugerencia: Candidato | null; opciones: Candidato[] },
  ): MovimientoBanco => ({
    id: f.id,
    fecha: f.fecha,
    descripcion: f.descripcion,
    referencia: f.referencia,
    importe: f.importe,
    estado: f.estado,
    concepto: f.concepto,
    nota: f.nota,
    gastoSugerido: f.sugerencia,
    automatico: f.automatico,
    extractoId: f.extracto_id,
    parejas: f.parejas ?? [],
    sugerencia: pareo?.sugerencia ?? null,
    opciones: pareo?.opciones ?? [],
  });

  /** Bloquea el movimiento; tiene que estar pendiente para conciliarlo o explicarlo. */
  async function pendiente(trx: Db, id: string) {
    const m = await trx
      .selectFrom('movimientos as m')
      .innerJoin('cuentas_fondos as c', 'c.id', 'm.cuenta_id')
      .select(['m.id', 'm.importe', 'm.estado', 'm.fecha', 'c.moneda'])
      .where('m.id', '=', id)
      .forUpdate('m')
      .executeTakeFirst();
    if (!m) throw noExiste('el movimiento');
    if (m.estado !== 'pendiente') {
      throw new AppError(409, 'ya_conciliado', 'El movimiento ya está conciliado o explicado.');
    }
    return m;
  }

  const cerrado = (a: Actor) => ({
    conciliado_por: a.usuarioId,
    conciliado_el: sql<Date>`now()`,
  });

  return {
    async cuentas(a: Actor): Promise<CuentaFondos[]> {
      const filas = await enCuenta(a, (trx) =>
        consultaCuentas(trx).orderBy('c.activa', 'desc').orderBy('c.nombre').execute(),
      );
      return filas.map(aCuenta);
    },

    async crearCuenta(a: Actor, input: z.output<typeof cuentaFondosSchema>): Promise<CuentaFondos> {
      return enCuenta(a, async (trx) => {
        try {
          const { id } = await trx
            .insertInto('cuentas_fondos')
            .values({ tenant_id: a.tenantId, ...columnasCuenta(input) })
            .returning('id')
            .executeTakeFirstOrThrow();
          return aCuenta(await cuenta(trx, id));
        } catch (err) {
          if (esDuplicado(err)) throw cuentaRepetida();
          throw err;
        }
      });
    },

    /** La moneda no cambia si ya hay movimientos (se mezclarían importes). */
    async editarCuenta(
      a: Actor,
      id: string,
      input: z.output<typeof cuentaFondosSchema>,
    ): Promise<CuentaFondos> {
      return enCuenta(a, async (trx) => {
        const actual = await cuenta(trx, id);
        if (actual.moneda !== input.moneda && actual.ultimo) {
          throw invalido('La cuenta ya tiene movimientos: no se le cambia la moneda.');
        }
        try {
          await trx
            .updateTable('cuentas_fondos')
            .set(columnasCuenta(input))
            .where('id', '=', id)
            .execute();
        } catch (err) {
          if (esDuplicado(err)) throw cuentaRepetida();
          throw err;
        }
        return aCuenta(await cuenta(trx, id));
      });
    },

    /** Movimientos de la cuenta con las sugerencias de pareo exacto para los pendientes. */
    async conciliacion(a: Actor, cuentaId: string): Promise<ConciliacionCuenta> {
      return enCuenta(a, async (trx) => {
        const c = await cuenta(trx, cuentaId);
        const filas = await consultaMovimientos(trx)
          .where('m.cuenta_id', '=', cuentaId)
          .orderBy('m.fecha', 'desc')
          .orderBy('m.creado_el', 'desc')
          .limit(2000)
          .execute();
        const pendientes = filas.filter((f) => f.estado === 'pendiente');
        let pareo = new Map<string, { sugerencia: Candidato | null; opciones: Candidato[] }>();
        if (pendientes.length > 0) {
          const fechas = pendientes.map((f) => f.fecha).sort();
          const libres = await candidatos(trx, c.moneda, {
            desde: sumarDias(fechas[0] ?? '', -DIAS_PAREO),
            hasta: sumarDias(fechas.at(-1) ?? '', DIAS_PAREO),
          });
          pareo = parearExacto(pendientes, libres);
        }
        const extractos = await trx
          .selectFrom('extractos')
          .selectAll()
          .where('cuenta_id', '=', cuentaId)
          .orderBy('creado_el', 'desc')
          .limit(50)
          .execute();
        // El resumen cuenta todos los movimientos, no solo los que entran en la lista.
        const r = await trx
          .selectFrom('movimientos')
          .select([
            sql<number>`count(*)`.as('total'),
            sql<number>`count(*) filter (where estado = 'conciliado')`.as('conciliados'),
            sql<number>`count(*) filter (where estado = 'explicado')`.as('explicados'),
            sql<number>`count(*) filter (where estado = 'pendiente')`.as('pendientes'),
            sql<number>`count(*) filter (where estado = 'conciliado' and automatico)`.as(
              'automaticos',
            ),
          ])
          .where('cuenta_id', '=', cuentaId)
          .executeTakeFirstOrThrow();
        return {
          cuenta: aCuenta(c),
          movimientos: filas.map((f) => aMovimiento(f, pareo.get(f.id))),
          extractos: extractos.map((e): Extracto => ({
            id: e.id,
            nombre: e.nombre,
            formato: e.formato,
            desde: e.desde,
            hasta: e.hasta,
            nuevos: e.nuevos,
            repetidos: e.repetidos,
            creadoEl: e.creado_el.toISOString(),
          })),
          resumen: {
            total: r.total,
            conciliados: r.conciliados,
            explicados: r.explicados,
            pendientes: r.pendientes,
            automaticos:
              r.conciliados === 0 ? 0 : Math.round((r.automaticos / r.conciliados) * 100),
          },
        };
      });
    },

    /** Importa un extracto CSV u OFX; los movimientos ya cargados (misma huella) se saltean. */
    async subirExtracto(
      a: Actor,
      cuentaId: string,
      archivo: { nombre: string; contenido: Buffer },
    ): Promise<{ extractoId: string; nuevos: number; repetidos: number; errores: string[] }> {
      if (archivo.contenido.length === 0 || archivo.contenido.length > ARCHIVO_MAX_BYTES) {
        throw invalido('El extracto tiene que pesar entre 1 byte y 5 MB.');
      }
      const texto = decodificar(archivo.contenido);
      if (texto === null) throw invalido('El extracto tiene que ser un CSV o un OFX (texto).');
      const leido = leerExtracto(texto);
      if (leido.movimientos.length === 0) {
        throw invalido(
          `No encontré movimientos en el extracto. ${leido.errores.slice(0, 3).join(' ')}`.trim(),
        );
      }
      const nombre = nombreSeguro(archivo.nombre, `extracto.${leido.formato}`);
      return enCuenta(a, async (trx) => {
        await cuenta(trx, cuentaId);
        const archivoId = await guardarArchivo(trx, almacen, a, 'extractos', {
          nombre,
          tipo: leido.formato === 'ofx' ? 'application/x-ofx' : 'text/csv',
          contenido: archivo.contenido,
        });
        const fechas = leido.movimientos.map((m) => m.fecha).sort();
        const { id: extractoId } = await trx
          .insertInto('extractos')
          .values({
            tenant_id: a.tenantId,
            cuenta_id: cuentaId,
            archivo_id: archivoId,
            nombre,
            formato: leido.formato,
            desde: fechas[0] ?? null,
            hasta: fechas.at(-1) ?? null,
            nuevos: 0,
            repetidos: 0,
            creado_por: a.usuarioId,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        let nuevos = 0;
        for (let i = 0; i < leido.movimientos.length; i += 1000) {
          const lote = leido.movimientos.slice(i, i + 1000);
          const insertados = await trx
            .insertInto('movimientos')
            .values(
              lote.map((m) => ({
                tenant_id: a.tenantId,
                cuenta_id: cuentaId,
                extracto_id: extractoId,
                fecha: m.fecha,
                descripcion: m.descripcion,
                referencia: m.referencia,
                importe: m.importe,
                huella: m.huella,
                creado_por: a.usuarioId,
              })),
            )
            .onConflict((oc) => oc.columns(['tenant_id', 'cuenta_id', 'huella']).doNothing())
            .returning('id')
            .execute();
          nuevos += insertados.length;
        }
        const repetidos = leido.movimientos.length - nuevos;
        await trx
          .updateTable('extractos')
          .set({ nuevos, repetidos })
          .where('id', '=', extractoId)
          .execute();
        return { extractoId, nuevos, repetidos, errores: leido.errores };
      });
    },

    async movimientoManual(
      a: Actor,
      cuentaId: string,
      input: z.output<typeof movimientoManualSchema>,
    ): Promise<{ id: string }> {
      return enCuenta(a, async (trx) => {
        await cuenta(trx, cuentaId);
        return trx
          .insertInto('movimientos')
          .values({
            tenant_id: a.tenantId,
            cuenta_id: cuentaId,
            fecha: input.fecha,
            descripcion: input.descripcion,
            referencia: input.referencia ?? null,
            importe: redondear(input.importe),
            creado_por: a.usuarioId,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
      });
    },

    /** Solo se borra un movimiento pendiente (lo conciliado se desconcilia primero). */
    async borrarMovimiento(a: Actor, id: string): Promise<void> {
      await enCuenta(a, async (trx) => {
        await pendiente(trx, id);
        await trx.deleteFrom('movimientos').where('id', '=', id).execute();
      });
    },

    /** Parejas posibles para elegir a mano: mismo signo y fecha cercana, las más parecidas antes. */
    async candidatosDe(a: Actor, movimientoId: string): Promise<Candidato[]> {
      return enCuenta(a, async (trx) => {
        const m = await pendiente(trx, movimientoId);
        const lista = await candidatos(trx, m.moneda, {
          desde: sumarDias(m.fecha, -DIAS_CANDIDATOS),
          hasta: sumarDias(m.fecha, DIAS_CANDIDATOS),
        });
        return lista
          .filter((c) => Math.sign(c.importe) === Math.sign(m.importe))
          .sort(
            (x, y) =>
              Math.abs(cents(x.importe) - cents(m.importe)) -
                Math.abs(cents(y.importe) - cents(m.importe)) || x.fecha.localeCompare(y.fecha),
          )
          .slice(0, 50);
      });
    },

    /**
     * Confirma parejas: la suma de los cobros o gastos elegidos tiene que dar el importe exacto
     * del movimiento. Siempre lo confirma una persona (también las sugerencias del pareo).
     */
    async conciliar(
      a: Actor,
      input: z.output<typeof conciliarSchema>,
    ): Promise<{ conciliados: number }> {
      return enCuenta(a, async (trx) => {
        for (const p of input.parejas) {
          const m = await pendiente(trx, p.movimientoId);
          // Bloquea los recibos: no se pueden anular mientras se concilian (ni al revés).
          if (p.cobros.length) {
            await trx
              .selectFrom('cobros')
              .select('id')
              .where('id', 'in', p.cobros)
              .orderBy('id')
              .forUpdate()
              .execute();
          }
          const elegidos = await candidatos(trx, m.moneda, { cobros: p.cobros, gastos: p.gastos });
          if (elegidos.length !== p.cobros.length + p.gastos.length) {
            throw invalido('Alguna pareja no existe, ya está conciliada o es de otra moneda.');
          }
          const suma = elegidos.reduce((s, c) => s + cents(c.importe), 0);
          if (suma !== cents(m.importe)) {
            throw invalido(
              `Las parejas suman ${pesos(suma / 100)} y el movimiento es de ${pesos(m.importe)}.`,
            );
          }
          try {
            await trx
              .insertInto('conciliaciones')
              .values(
                elegidos.map((c) => ({
                  tenant_id: a.tenantId,
                  movimiento_id: m.id,
                  cobro_id: c.tipo === 'cobro' ? c.id : null,
                  gasto_id: c.tipo === 'cobro' ? null : c.id,
                  importe: c.importe,
                })),
              )
              .execute();
          } catch (err) {
            if (esDuplicado(err)) {
              throw new AppError(
                409,
                'ya_conciliado',
                'Una pareja ya se concilió con otro movimiento.',
              );
            }
            throw err;
          }
          await trx
            .updateTable('movimientos')
            .set({ estado: 'conciliado', automatico: p.automatico, ...cerrado(a) })
            .where('id', '=', m.id)
            .execute();
        }
        return { conciliados: input.parejas.length };
      });
    },

    /** Sin pareja pero explicado: comisión, impuesto, transferencia propia, etc. */
    async explicar(a: Actor, id: string, input: z.output<typeof explicarSchema>): Promise<void> {
      await enCuenta(a, async (trx) => {
        await pendiente(trx, id);
        await trx
          .updateTable('movimientos')
          .set({
            estado: 'explicado',
            concepto: input.concepto,
            nota: input.nota ?? null,
            ...cerrado(a),
          })
          .where('id', '=', id)
          .execute();
      });
    },

    /** Un débito sin pareja (comisión, servicio) pasa a ser un gasto aprobado y queda conciliado. */
    async crearGasto(
      a: Actor,
      id: string,
      input: z.output<typeof gastoDesdeMovimientoSchema>,
    ): Promise<{ gastoId: string }> {
      return enCuenta(a, async (trx) => {
        const m = await pendiente(trx, id);
        if (m.importe > 0)
          throw invalido('Solo un débito (importe negativo) se convierte en gasto.');
        const { id: gastoId } = await trx
          .insertInto('gastos')
          .values({
            tenant_id: a.tenantId,
            fecha: m.fecha,
            proveedor: input.proveedor,
            descripcion: input.descripcion,
            categoria: input.categoria,
            moneda: m.moneda,
            neto: -m.importe,
            usuario_id: a.usuarioId,
            estado: 'aprobado',
            revisado_por: a.usuarioId,
            revisado_el: sql<Date>`now()`,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await trx
          .insertInto('conciliaciones')
          .values({
            tenant_id: a.tenantId,
            movimiento_id: m.id,
            gasto_id: gastoId,
            importe: m.importe,
          })
          .execute();
        await trx
          .updateTable('movimientos')
          .set({ estado: 'conciliado', automatico: false, ...cerrado(a) })
          .where('id', '=', m.id)
          .execute();
        return { gastoId };
      });
    },

    /** Vuelve a dejar pendiente un movimiento conciliado o explicado (las parejas quedan libres). */
    async desconciliar(a: Actor, id: string): Promise<void> {
      await enCuenta(a, async (trx) => {
        const r = await trx
          .updateTable('movimientos')
          .set({
            estado: 'pendiente',
            concepto: null,
            nota: null,
            automatico: false,
            conciliado_por: null,
            conciliado_el: null,
          })
          .where('id', '=', id)
          .where('estado', '<>', 'pendiente')
          .returning('id')
          .executeTakeFirst();
        if (!r) throw noExiste('el movimiento conciliado');
        await trx.deleteFrom('conciliaciones').where('movimiento_id', '=', id).execute();
      });
    },

    /**
     * Flujo de fondos en pesos: saldo de las cuentas activas, lo que entró y salió en los últimos
     * seis meses (sin transferencias propias) y la proyección de las próximas ocho semanas.
     */
    async flujo(a: Actor): Promise<FlujoFondos> {
      const porCobrar = (await cobranzas.porCobrar(a)).filter((c) => c.moneda === 'ARS');
      return enCuenta(a, async (trx) => {
        const hoy = await hoyAr(trx);
        const cuentas = (
          await consultaCuentas(trx)
            .where('c.moneda', '=', 'ARS')
            .where('c.activa', '=', true)
            .orderBy('c.nombre')
            .execute()
        ).map(aCuenta);
        const desde = `${sumarDias(hoy.slice(0, 8) + '01', -150).slice(0, 7)}-01`;
        const { rows: meses } = await sql<{ mes: string; ingresos: number; egresos: number }>`
          select to_char(m.fecha, 'YYYY-MM') as mes,
            coalesce(sum(m.importe) filter (where m.importe > 0), 0)::float8 as ingresos,
            coalesce(-sum(m.importe) filter (where m.importe < 0), 0)::float8 as egresos
          from movimientos m join cuentas_fondos c on c.id = m.cuenta_id
          where c.moneda = 'ARS' and m.fecha >= ${desde}::date
            and m.concepto is distinct from 'transferencia'
          group by 1 order by 1`.execute(trx);
        const reintegros = await trx
          .selectFrom('gastos')
          .select('total')
          .where('moneda', '=', 'ARS')
          .where('estado', '=', 'aprobado')
          .where('reintegro', '=', 'pendiente')
          .execute();
        const saldo = redondear(cuentas.reduce((s, c) => s + c.saldo, 0));
        return {
          moneda: 'ARS',
          hoy,
          saldo,
          cuentas: cuentas.map((c) => ({
            id: c.id,
            nombre: c.nombre,
            tipo: c.tipo,
            saldo: c.saldo,
          })),
          meses,
          semanas: proyectarFlujo(
            hoy,
            saldo,
            porCobrar.map((c) => ({ fecha: c.vencimiento, importe: c.saldo })),
            reintegros.map((r) => ({ fecha: hoy, importe: r.total })),
          ),
          vencido: redondear(
            porCobrar.filter((c) => c.vencimiento < hoy).reduce((s, c) => s + c.saldo, 0),
          ),
        };
      });
    },
  };
}

const cuentaRepetida = () =>
  new AppError(409, 'cuenta_repetida', 'Ya hay una cuenta con ese nombre.');

const columnasCuenta = (input: z.output<typeof cuentaFondosSchema>) => ({
  nombre: input.nombre,
  tipo: input.tipo,
  banco: input.banco ?? null,
  numero: input.numero ?? null,
  moneda: input.moneda,
  saldo_inicial: input.saldoInicial,
  fecha_saldo: input.fechaSaldo,
  activa: input.activa,
});

export type FinanzasService = ReturnType<typeof createFinanzasService>;
