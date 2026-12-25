import {
  TIPO_COMPROBANTE_NOMBRE,
  calcularItem,
  calcularTotales,
  letraPara,
  llevaIva,
  minutosAHoras,
  numeroComprobante,
  type ComprobanteDetalle,
  type ComprobanteResumen,
  type Facturable,
  type Letra,
  type ParteComprobante,
  type Talonario,
  type TipoComprobante,
  comprobanteSchema,
  facturarProyectoSchema,
  notaSchema,
  talonarioSchema,
  itemComprobanteSchema,
  renglonGasto,
  type RefacturarComo,
} from '@quixote/shared';
import { sql } from 'kysely';
import type { z } from 'zod';
import { withTenant, type Db } from '../db/index.js';
import { AppError } from '../http/errors.js';
import { escaparHtml, type Mailer } from '../mail.js';
import type { Actor } from '../negocio/servicio.js';
import { generarPdf, nombrePdf } from './pdf.js';

type Item = z.output<typeof itemComprobanteSchema>;

const noExiste = (que: string) => new AppError(404, 'no_existe', `No existe ${que}.`);
const invalido = (mensaje: string) => new AppError(400, 'datos_invalidos', mensaje);
const esDuplicado = (err: unknown) => (err as { code?: string } | null)?.code === '23505';

/** Fecha de hoy en la Argentina (la API corre en UTC). */
const HOY_AR = sql<string>`(now() at time zone 'America/Argentina/Buenos_Aires')::date`;

/** P3 · Facturación: talonarios, borradores, emisión, notas, PDF y envío por mail. */
export function createFacturacionService(db: Db, mailer: Mailer) {
  const enCuenta = <T>(a: Actor, fn: (trx: Db) => Promise<T>) => withTenant(db, a.tenantId, fn);

  async function empresa(trx: Db) {
    const e = await trx.selectFrom('empresas').selectAll().executeTakeFirst();
    if (!e?.condicion_iva) {
      throw invalido(
        'Completá los datos de la empresa y su condición frente al IVA en Configuración.',
      );
    }
    return { ...e, condicion_iva: e.condicion_iva };
  }

  async function cliente(trx: Db, id: string) {
    const c = await trx.selectFrom('clientes').selectAll().where('id', '=', id).executeTakeFirst();
    if (!c) throw invalido('El cliente no existe.');
    return c;
  }

  async function talonarioActivo(trx: Db, id: string) {
    const t = await trx
      .selectFrom('talonarios')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (!t) throw invalido('El talonario no existe.');
    if (!t.activo) throw invalido('El talonario está desactivado.');
    return t;
  }

  /** Comprobante en borrador (bloqueado hasta el fin de la transacción), o 404/409. */
  async function borrador(trx: Db, id: string) {
    const c = await trx
      .selectFrom('comprobantes')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (!c) throw noExiste('el comprobante');
    if (c.estado !== 'borrador') {
      throw new AppError(409, 'comprobante_emitido', 'Un comprobante emitido no se cambia.');
    }
    return c;
  }

  /** Reemplaza los ítems del borrador y recalcula neto, IVA y total con la letra dada. */
  async function guardarItems(trx: Db, a: Actor, id: string, items: Item[], letra: Letra) {
    const filas = items.map((it, i) => {
      const alicuota = llevaIva(letra) ? it.alicuotaIva : 0;
      return {
        tenant_id: a.tenantId,
        comprobante_id: id,
        descripcion: it.descripcion,
        cantidad: it.cantidad,
        precio_unitario: it.precioUnitario,
        alicuota_iva: alicuota,
        ...calcularItem({ ...it, alicuotaIva: alicuota }, letra),
        orden: i,
      };
    });
    await trx.deleteFrom('comprobante_items').where('comprobante_id', '=', id).execute();
    await trx.insertInto('comprobante_items').values(filas).execute();
    const totales = calcularTotales(items, letra);
    await trx
      .updateTable('comprobantes')
      .set({ ...totales, letra })
      .where('id', '=', id)
      .execute();
  }

  /**
   * Gastos aprobados, re-facturables y sin facturar (P5), de un proyecto o de todos. Solo en pesos:
   * la factura del proyecto es en pesos y no hay cotización para pasar un gasto en dólares.
   */
  function gastosRefacturables(trx: Db, proyectoId?: string) {
    return trx
      .selectFrom('gastos')
      .select([
        'id',
        'proyecto_id',
        'fecha',
        'proveedor',
        'descripcion',
        'neto',
        'iva',
        'refacturar_como',
      ])
      .where('estado', '=', 'aprobado')
      .where('refacturable', '=', true)
      .where('moneda', '=', 'ARS')
      .where('comprobante_id', 'is', null)
      .$if(proyectoId !== undefined, (q) =>
        q.where('proyecto_id', '=', proyectoId ?? '').forUpdate(),
      )
      .orderBy('fecha')
      .execute();
  }

  /** Lo que ese gasto suma a la factura antes del IVA. */
  const importeGasto = (g: { neto: number; iva: number; refacturar_como: RefacturarComo }) =>
    renglonGasto({ ...g, como: g.refacturar_como }).precioUnitario;

  async function itemsDe(trx: Db, id: string): Promise<Item[]> {
    const filas = await trx
      .selectFrom('comprobante_items')
      .select(['descripcion', 'cantidad', 'precio_unitario', 'alicuota_iva'])
      .where('comprobante_id', '=', id)
      .orderBy('orden')
      .execute();
    return filas.map((f) => ({
      descripcion: f.descripcion,
      cantidad: f.cantidad,
      precioUnitario: f.precio_unitario,
      alicuotaIva: f.alicuota_iva,
    }));
  }

  /** Total disponible para notas de crédito: la factura menos las notas de crédito emitidas. */
  async function saldoAcreditable(trx: Db, facturaId: string, total: number, sinContar?: string) {
    const r = await trx
      .selectFrom('comprobantes')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('total'), sql<number>`0`).as('n'))
      .where('asociado_id', '=', facturaId)
      .where('tipo', '=', 'nota_credito')
      .where('estado', '=', 'emitido')
      .$if(sinContar !== undefined, (q) => q.where('id', '!=', sinContar ?? ''))
      .executeTakeFirstOrThrow();
    return Math.round((total - r.n) * 100) / 100;
  }

  const parteEmisor = (e: Awaited<ReturnType<typeof empresa>>): ParteComprobante => ({
    nombre: e.razon_social,
    cuit: e.cuit,
    domicilio: e.domicilio,
    condicionIva: e.condicion_iva,
  });
  const parteCliente = (c: Awaited<ReturnType<typeof cliente>>): ParteComprobante => ({
    nombre: c.nombre,
    cuit: c.cuit,
    domicilio: c.domicilio,
    condicionIva: c.condicion_iva,
  });

  function listado(trx: Db) {
    return trx
      .selectFrom('comprobantes as c')
      .innerJoin('clientes as cl', 'cl.id', 'c.cliente_id')
      .innerJoin('talonarios as t', 't.id', 'c.talonario_id')
      .leftJoin('proyectos as p', 'p.id', 'c.proyecto_id')
      .select([
        'c.id',
        'c.tipo',
        'c.letra',
        'c.numero',
        'c.estado',
        'c.fecha',
        'c.moneda',
        'c.total',
        'c.enviado_el',
        'c.cliente_id',
        'cl.nombre as cliente_nombre',
        'c.proyecto_id',
        'p.nombre as proyecto_nombre',
        't.punto_venta',
      ]);
  }

  type FilaListado = Awaited<ReturnType<ReturnType<typeof listado>['execute']>>[number];
  const resumen = (f: FilaListado): ComprobanteResumen => ({
    id: f.id,
    tipo: f.tipo,
    letra: f.letra,
    puntoVenta: f.punto_venta,
    numero: f.numero,
    estado: f.estado,
    cliente: { id: f.cliente_id, nombre: f.cliente_nombre },
    proyecto:
      f.proyecto_id && f.proyecto_nombre ? { id: f.proyecto_id, nombre: f.proyecto_nombre } : null,
    fecha: f.fecha,
    moneda: f.moneda,
    total: f.total,
    enviadoEl: f.enviado_el?.toISOString() ?? null,
  });

  async function detalle(trx: Db, id: string): Promise<ComprobanteDetalle> {
    const f = await listado(trx)
      .select([
        'c.talonario_id',
        'c.neto',
        'c.iva',
        'c.observaciones',
        'c.emisor',
        'c.receptor',
        'c.asociado_id',
        'c.enviado_a',
      ])
      .where('c.id', '=', id)
      .executeTakeFirst();
    if (!f) throw noExiste('el comprobante');
    const [items, notas, asociado, horas, hitos, emisorActual, clienteActual] = await Promise.all([
      trx
        .selectFrom('comprobante_items')
        .select(['descripcion', 'cantidad', 'precio_unitario', 'alicuota_iva', 'neto', 'iva'])
        .where('comprobante_id', '=', id)
        .orderBy('orden')
        .execute(),
      listado(trx).where('c.asociado_id', '=', id).orderBy('c.creado_el').execute(),
      f.asociado_id
        ? listado(trx).where('c.id', '=', f.asociado_id).executeTakeFirst()
        : Promise.resolve(undefined),
      trx
        .selectFrom('horas')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('comprobante_id', '=', id)
        .executeTakeFirstOrThrow(),
      trx
        .selectFrom('hitos')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('comprobante_id', '=', id)
        .executeTakeFirstOrThrow(),
      // En un borrador, emisor y receptor son los datos de hoy (al emitir quedan fijos).
      f.emisor ? Promise.resolve(null) : trx.selectFrom('empresas').selectAll().executeTakeFirst(),
      f.receptor ? Promise.resolve(null) : cliente(trx, f.cliente_id),
    ]);
    return {
      ...resumen(f),
      talonarioId: f.talonario_id,
      neto: f.neto,
      iva: f.iva,
      observaciones: f.observaciones,
      emisor:
        f.emisor ??
        (emisorActual
          ? {
              nombre: emisorActual.razon_social,
              cuit: emisorActual.cuit,
              domicilio: emisorActual.domicilio,
              condicionIva: emisorActual.condicion_iva ?? '',
            }
          : null),
      receptor: f.receptor ?? (clienteActual ? parteCliente(clienteActual) : null),
      items: items.map((i) => ({
        descripcion: i.descripcion,
        cantidad: i.cantidad,
        precioUnitario: i.precio_unitario,
        alicuotaIva: i.alicuota_iva,
        neto: i.neto,
        iva: i.iva,
      })),
      asociado: asociado
        ? {
            id: asociado.id,
            tipo: asociado.tipo,
            letra: asociado.letra,
            numero: numeroComprobante(asociado.punto_venta, asociado.numero),
          }
        : null,
      notas: notas.map((n) => ({
        id: n.id,
        tipo: n.tipo,
        numero: numeroComprobante(n.punto_venta, n.numero),
        estado: n.estado,
        total: n.total,
      })),
      enviadoA: f.enviado_a,
      horas: horas.n,
      hitos: hitos.n,
    };
  }

  async function crear(
    trx: Db,
    a: Actor,
    datos: {
      tipo: TipoComprobante;
      letra: Letra;
      talonarioId: string;
      clienteId: string;
      proyectoId?: string | null;
      asociadoId?: string | null;
      moneda: 'ARS' | 'USD';
      observaciones?: string | undefined;
      items: Item[];
    },
  ): Promise<string> {
    const { id } = await trx
      .insertInto('comprobantes')
      .values({
        tenant_id: a.tenantId,
        tipo: datos.tipo,
        letra: datos.letra,
        talonario_id: datos.talonarioId,
        cliente_id: datos.clienteId,
        proyecto_id: datos.proyectoId ?? null,
        asociado_id: datos.asociadoId ?? null,
        moneda: datos.moneda,
        observaciones: datos.observaciones ?? null,
        creado_por: a.usuarioId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await guardarItems(trx, a, id, datos.items, datos.letra);
    return id;
  }

  return {
    // --- Talonarios (P0) --------------------------------------------------------------------
    async talonarios(a: Actor): Promise<Talonario[]> {
      const filas = await enCuenta(a, (trx) =>
        trx
          .selectFrom('talonarios as t')
          .select((eb) => [
            't.id',
            't.punto_venta',
            't.descripcion',
            't.activo',
            eb
              .selectFrom('comprobantes as c')
              .select((e) => e.fn.countAll<number>().as('n'))
              .whereRef('c.talonario_id', '=', 't.id')
              .where('c.estado', '=', 'emitido')
              .as('emitidos'),
          ])
          .orderBy('t.punto_venta')
          .execute(),
      );
      return filas.map((t) => ({
        id: t.id,
        puntoVenta: t.punto_venta,
        descripcion: t.descripcion,
        activo: t.activo,
        emitidos: t.emitidos ?? 0,
      }));
    },

    async guardarTalonario(
      a: Actor,
      input: z.output<typeof talonarioSchema>,
      id?: string,
    ): Promise<{ id: string }> {
      const fila = {
        punto_venta: input.puntoVenta,
        descripcion: input.descripcion,
        activo: input.activo,
      };
      return enCuenta(a, async (trx) => {
        try {
          if (!id) {
            return await trx
              .insertInto('talonarios')
              .values({ tenant_id: a.tenantId, ...fila })
              .returning('id')
              .executeTakeFirstOrThrow();
          }
          const actual = await trx
            .selectFrom('talonarios as t')
            .select((eb) => [
              't.punto_venta',
              eb
                .exists(
                  eb
                    .selectFrom('comprobantes as c')
                    .select('c.id')
                    .whereRef('c.talonario_id', '=', 't.id'),
                )
                .as('usado'),
            ])
            .where('t.id', '=', id)
            .executeTakeFirst();
          if (!actual) throw noExiste('el talonario');
          // Con comprobantes, el punto de venta queda fijo (ya está impreso en ellos).
          if (actual.usado && actual.punto_venta !== input.puntoVenta) {
            throw new AppError(409, 'talonario_usado', 'El talonario ya tiene comprobantes.');
          }
          await trx.updateTable('talonarios').set(fila).where('id', '=', id).execute();
          return { id };
        } catch (err) {
          if (esDuplicado(err)) {
            throw new AppError(
              409,
              'punto_repetido',
              'Ya hay un talonario con ese punto de venta.',
            );
          }
          throw err;
        }
      });
    },

    // --- Para facturar ----------------------------------------------------------------------
    async facturable(a: Actor): Promise<Facturable[]> {
      return enCuenta(a, async (trx) => {
        const [horas, hitos, gastos] = await Promise.all([
          trx
            .selectFrom('horas as h')
            .innerJoin('usuarios as u', 'u.id', 'h.usuario_id')
            .select([
              'h.id',
              'h.proyecto_id',
              'h.fecha',
              'h.minutos',
              'h.descripcion',
              'h.tarifa_hora',
              'u.nombre as usuario',
            ])
            .where('h.estado', '=', 'aprobada')
            .where('h.facturable', '=', true)
            .where('h.comprobante_id', 'is', null)
            .orderBy('h.fecha')
            .execute(),
          trx
            .selectFrom('hitos')
            .select(['id', 'proyecto_id', 'nombre', 'monto', 'fecha'])
            .where('estado', '=', 'cumplido')
            .where('comprobante_id', 'is', null)
            .orderBy('fecha')
            .execute(),
          gastosRefacturables(trx),
        ]);
        const ids = [
          ...new Set([...horas, ...hitos, ...gastos].map((x) => x.proyecto_id ?? '')),
        ].filter(Boolean);
        if (ids.length === 0) return [];
        const proyectos = await trx
          .selectFrom('proyectos as p')
          .innerJoin('clientes as c', 'c.id', 'p.cliente_id')
          .select([
            'p.id',
            'p.nombre',
            'p.tipo_facturacion',
            'c.id as cliente_id',
            'c.nombre as cliente',
          ])
          .where('p.id', 'in', ids)
          .orderBy('p.nombre')
          .execute();
        return proyectos.map((p) => {
          const h = horas.filter((x) => x.proyecto_id === p.id);
          const m = hitos.filter((x) => x.proyecto_id === p.id);
          const g = gastos.filter((x) => x.proyecto_id === p.id);
          const monto =
            h.reduce((s, x) => s + minutosAHoras(x.minutos) * x.tarifa_hora, 0) +
            m.reduce((s, x) => s + x.monto, 0) +
            g.reduce((s, x) => s + importeGasto(x), 0);
          return {
            proyecto: { id: p.id, nombre: p.nombre, tipoFacturacion: p.tipo_facturacion },
            cliente: { id: p.cliente_id, nombre: p.cliente },
            horas: h.map((x) => ({
              id: x.id,
              fecha: x.fecha,
              minutos: x.minutos,
              descripcion: x.descripcion,
              usuario: x.usuario,
              tarifaHora: x.tarifa_hora,
            })),
            hitos: m.map((x) => ({ id: x.id, nombre: x.nombre, monto: x.monto, fecha: x.fecha })),
            gastos: g.map((x) => ({
              id: x.id,
              fecha: x.fecha,
              proveedor: x.proveedor,
              descripcion: x.descripcion,
              neto: importeGasto(x),
            })),
            monto: Math.round(monto * 100) / 100,
          };
        });
      });
    },

    // --- Comprobantes -----------------------------------------------------------------------
    async comprobantes(a: Actor, clienteId?: string): Promise<ComprobanteResumen[]> {
      const filas = await enCuenta(a, (trx) =>
        listado(trx)
          .$if(clienteId !== undefined, (q) => q.where('c.cliente_id', '=', clienteId ?? ''))
          .orderBy('c.creado_el', 'desc')
          .limit(500)
          .execute(),
      );
      return filas.map(resumen);
    },

    comprobante(a: Actor, id: string): Promise<ComprobanteDetalle> {
      return enCuenta(a, (trx) => detalle(trx, id));
    },

    /** Borrador de factura armado a mano. */
    async crearBorrador(
      a: Actor,
      input: z.output<typeof comprobanteSchema>,
    ): Promise<{ id: string }> {
      return enCuenta(a, async (trx) => {
        const [e, c] = await Promise.all([empresa(trx), cliente(trx, input.clienteId)]);
        await talonarioActivo(trx, input.talonarioId);
        const id = await crear(trx, a, {
          tipo: 'factura',
          letra: letraPara(e.condicion_iva, c.condicion_iva),
          ...input,
        });
        return { id };
      });
    },

    /**
     * Borrador desde un proyecto: una línea por tarea y tarifa con las horas aprobadas, y una por
     * hito cumplido. Las horas y los hitos quedan tomados por este borrador (si se borra, se
     * liberan); si otro los tomó antes, no se arma nada.
     */
    async facturarProyecto(
      a: Actor,
      input: z.output<typeof facturarProyectoSchema>,
    ): Promise<{ id: string }> {
      return enCuenta(a, async (trx) => {
        const p = await trx
          .selectFrom('proyectos')
          .select(['id', 'nombre', 'cliente_id'])
          .where('id', '=', input.proyectoId)
          .executeTakeFirst();
        if (!p) throw noExiste('el proyecto');
        const [e, c] = await Promise.all([empresa(trx), cliente(trx, p.cliente_id)]);
        await talonarioActivo(trx, input.talonarioId);

        // Bloquea lo que va a tomar: dos personas facturando a la vez no lo facturan dos veces.
        const horas = input.horaIds.length
          ? await trx
              .selectFrom('horas as h')
              .leftJoin('tareas as t', 't.id', 'h.tarea_id')
              .select(['h.id', 'h.minutos', 'h.tarifa_hora', 't.nombre as tarea'])
              .where('h.id', 'in', input.horaIds)
              .where('h.proyecto_id', '=', p.id)
              .where('h.estado', '=', 'aprobada')
              .where('h.facturable', '=', true)
              .where('h.comprobante_id', 'is', null)
              .forUpdate('h')
              .execute()
          : [];
        const hitos = input.hitoIds.length
          ? await trx
              .selectFrom('hitos')
              .select(['id', 'nombre', 'monto'])
              .where('id', 'in', input.hitoIds)
              .where('proyecto_id', '=', p.id)
              .where('estado', '=', 'cumplido')
              .where('comprobante_id', 'is', null)
              .forUpdate()
              .execute()
          : [];
        const gastos = await gastosRefacturables(trx, p.id);
        if (
          horas.length !== new Set(input.horaIds).size ||
          hitos.length !== new Set(input.hitoIds).size
        ) {
          throw new AppError(
            409,
            'ya_facturado',
            'Algunas horas o hitos ya no están para facturar.',
          );
        }

        const grupos = new Map<string, { tarea: string; tarifa: number; minutos: number }>();
        for (const h of horas) {
          const tarea = h.tarea ?? 'Horas de trabajo';
          const clave = `${tarea}|${String(h.tarifa_hora)}`;
          const g = grupos.get(clave) ?? { tarea, tarifa: h.tarifa_hora, minutos: 0 };
          g.minutos += h.minutos;
          grupos.set(clave, g);
        }
        const items: Item[] = [
          ...[...grupos.values()].map((g) => ({
            descripcion: `${g.tarea} · ${p.nombre} (horas)`,
            cantidad: minutosAHoras(g.minutos),
            precioUnitario: g.tarifa,
            alicuotaIva: 21,
          })),
          ...hitos.map((h) => ({
            descripcion: `Hito «${h.nombre}» · ${p.nombre}`,
            cantidad: 1,
            precioUnitario: h.monto,
            alicuotaIva: 21,
          })),
          ...gastos.map((g) => ({
            descripcion: `Gasto re-facturado: ${g.descripcion} (${g.proveedor})`,
            cantidad: 1,
            ...renglonGasto({ ...g, como: g.refacturar_como }),
          })),
        ];
        if (items.length === 0) throw invalido('El proyecto no tiene nada para facturar.');
        const id = await crear(trx, a, {
          tipo: 'factura',
          letra: letraPara(e.condicion_iva, c.condicion_iva),
          talonarioId: input.talonarioId,
          clienteId: p.cliente_id,
          proyectoId: p.id,
          moneda: 'ARS',
          items,
        });
        if (horas.length) {
          await trx
            .updateTable('horas')
            .set({ comprobante_id: id })
            .where(
              'id',
              'in',
              horas.map((h) => h.id),
            )
            .execute();
        }
        if (gastos.length) {
          await trx
            .updateTable('gastos')
            .set({ comprobante_id: id })
            .where(
              'id',
              'in',
              gastos.map((g) => g.id),
            )
            .execute();
        }
        if (hitos.length) {
          await trx
            .updateTable('hitos')
            .set({ comprobante_id: id })
            .where(
              'id',
              'in',
              hitos.map((h) => h.id),
            )
            .execute();
        }
        return { id };
      });
    },

    async editarBorrador(
      a: Actor,
      id: string,
      input: z.output<typeof comprobanteSchema>,
    ): Promise<void> {
      await enCuenta(a, async (trx) => {
        const c = await borrador(trx, id);
        const [e, cl] = await Promise.all([empresa(trx), cliente(trx, input.clienteId)]);
        await talonarioActivo(trx, input.talonarioId);
        // Un borrador con horas o hitos, o una nota, sigue con su cliente.
        const tomado = c.proyecto_id !== null || c.asociado_id !== null;
        if (tomado && input.clienteId !== c.cliente_id) {
          throw invalido('Este borrador no puede cambiar de cliente.');
        }
        if (tomado && input.moneda !== c.moneda) {
          throw invalido('Este borrador no puede cambiar de moneda.');
        }
        if (c.asociado_id) {
          const factura = await trx
            .selectFrom('comprobantes')
            .select(['talonario_id', 'total'])
            .where('id', '=', c.asociado_id)
            .executeTakeFirstOrThrow();
          if (input.talonarioId !== factura.talonario_id) {
            throw invalido('La nota va en el mismo talonario que su factura.');
          }
        }
        await trx
          .updateTable('comprobantes')
          .set({
            cliente_id: input.clienteId,
            talonario_id: input.talonarioId,
            moneda: input.moneda,
            observaciones: input.observaciones ?? null,
          })
          .where('id', '=', id)
          .execute();
        const letra = c.tipo === 'factura' ? letraPara(e.condicion_iva, cl.condicion_iva) : c.letra;
        await guardarItems(trx, a, id, input.items, letra);
      });
    },

    async borrarBorrador(a: Actor, id: string): Promise<void> {
      await enCuenta(a, async (trx) => {
        await borrador(trx, id);
        await trx.deleteFrom('comprobantes').where('id', '=', id).execute();
      });
    },

    /**
     * Emitir: toma el número siguiente del talonario (por tipo y letra), fija emisor, receptor y
     * fecha, y desde ahí el comprobante no cambia. Siempre lo hace una persona.
     */
    async emitir(a: Actor, id: string): Promise<ComprobanteDetalle> {
      return enCuenta(a, async (trx) => {
        const c = await borrador(trx, id);
        const [e, cl] = await Promise.all([empresa(trx), cliente(trx, c.cliente_id)]);
        if (!e.cuit || !e.domicilio) {
          throw invalido('Completá el CUIT y el domicilio de la empresa en Configuración.');
        }
        await talonarioActivo(trx, c.talonario_id);

        let letra = c.letra;
        if (c.tipo === 'factura') {
          // La condición del cliente pudo cambiar desde que se armó el borrador.
          letra = letraPara(e.condicion_iva, cl.condicion_iva);
          if (letra !== c.letra) await guardarItems(trx, a, id, await itemsDe(trx, id), letra);
        } else if (c.asociado_id) {
          // Bloquea la factura: dos notas a la vez no pueden acreditar más de lo que queda.
          const factura = await trx
            .selectFrom('comprobantes')
            .select(['estado', 'total'])
            .where('id', '=', c.asociado_id)
            .forUpdate()
            .executeTakeFirstOrThrow();
          if (factura.estado !== 'emitido') throw invalido('La factura asociada no está emitida.');
          if (c.tipo === 'nota_credito') {
            const total = await trx
              .selectFrom('comprobantes')
              .select('total')
              .where('id', '=', id)
              .executeTakeFirstOrThrow();
            if (total.total > (await saldoAcreditable(trx, c.asociado_id, factura.total))) {
              throw invalido('La nota de crédito supera lo que queda de la factura.');
            }
          }
        }

        const { ultimo } = await trx
          .insertInto('numeradores')
          .values({
            tenant_id: a.tenantId,
            talonario_id: c.talonario_id,
            tipo: c.tipo,
            letra,
            ultimo: 1,
          })
          .onConflict((oc) =>
            oc.columns(['talonario_id', 'tipo', 'letra']).doUpdateSet({
              ultimo: sql<number>`numeradores.ultimo + 1`,
            }),
          )
          .returning('ultimo')
          .executeTakeFirstOrThrow();

        await trx
          .updateTable('comprobantes')
          .set({
            estado: 'emitido',
            numero: ultimo,
            fecha: HOY_AR,
            emisor: JSON.stringify(parteEmisor(e)),
            receptor: JSON.stringify(parteCliente(cl)),
            emitido_el: sql<Date>`now()`,
          })
          .where('id', '=', id)
          .execute();
        if (c.tipo === 'factura') {
          await trx
            .updateTable('hitos')
            .set({ estado: 'facturado' })
            .where('comprobante_id', '=', id)
            .execute();
        }
        return detalle(trx, id);
      });
    },

    /** Nota de crédito o débito (borrador) asociada a una factura emitida: misma letra y talonario. */
    async crearNota(
      a: Actor,
      facturaId: string,
      input: z.output<typeof notaSchema>,
    ): Promise<{ id: string }> {
      return enCuenta(a, async (trx) => {
        const f = await trx
          .selectFrom('comprobantes')
          .selectAll()
          .where('id', '=', facturaId)
          .executeTakeFirst();
        if (!f) throw noExiste('la factura');
        if (f.tipo !== 'factura' || f.estado !== 'emitido') {
          throw invalido('Las notas se hacen sobre una factura emitida.');
        }
        if (input.tipo === 'nota_credito') {
          const total = calcularTotales(input.items, f.letra).total;
          if (total > (await saldoAcreditable(trx, facturaId, f.total))) {
            throw invalido('La nota de crédito supera lo que queda de la factura.');
          }
        }
        const id = await crear(trx, a, {
          tipo: input.tipo,
          letra: f.letra,
          talonarioId: f.talonario_id,
          clienteId: f.cliente_id,
          proyectoId: f.proyecto_id,
          asociadoId: f.id,
          moneda: f.moneda,
          observaciones: input.observaciones,
          items: input.items,
        });
        return { id };
      });
    },

    async pdf(a: Actor, id: string): Promise<{ nombre: string; contenido: Buffer }> {
      const c = await enCuenta(a, (trx) => detalle(trx, id));
      return { nombre: nombrePdf(c), contenido: await generarPdf(c) };
    },

    /**
     * Envía el PDF por mail. En la demo los clientes son de ejemplo: el mail le llega al dueño de
     * la cuenta (la persona invitada), no al cliente, para no escribirle a direcciones inventadas.
     */
    async enviar(a: Actor, id: string): Promise<{ enviadoA: string }> {
      const { c, destino, emailCliente } = await enCuenta(a, async (trx) => {
        const c = await detalle(trx, id);
        if (c.estado !== 'emitido') {
          throw new AppError(409, 'sin_emitir', 'Emití el comprobante antes de enviarlo.');
        }
        const [duenio, cl] = await Promise.all([
          trx
            .selectFrom('usuarios')
            .select('email')
            .where('rol', '=', 'duenio')
            .orderBy('creado_el')
            .executeTakeFirst(),
          trx
            .selectFrom('clientes')
            .select('email')
            .where('id', '=', c.cliente.id)
            .executeTakeFirst(),
        ]);
        if (!duenio) throw invalido('La cuenta no tiene dueño a quien enviarle el mail.');
        return { c, destino: duenio.email, emailCliente: cl?.email ?? null };
      });

      const titulo = `${TIPO_COMPROBANTE_NOMBRE[c.tipo]} ${c.letra} ${numeroComprobante(c.puntoVenta, c.numero)}`;
      const emisor = c.emisor?.nombre ?? 'Quixote';
      const total = new Intl.NumberFormat('es-AR', {
        style: 'currency',
        currency: c.moneda,
      }).format(c.total);
      const aviso = emailCliente
        ? `En la demo este mail te llega a vos en lugar de a ${emailCliente}.`
        : 'En la demo este mail te llega a vos en lugar de al cliente.';
      await mailer.enviar({
        to: destino,
        subject: `${titulo} de ${emisor}`,
        text: `Hola ${c.cliente.nombre}:\n\nTe enviamos la ${titulo} por ${total}. El PDF va adjunto.\n\n${aviso}\nComprobante de demostración, sin validez fiscal.`,
        html: `<p>Hola ${escaparHtml(c.cliente.nombre)}:</p><p>Te enviamos la <strong>${escaparHtml(titulo)}</strong> por <strong>${escaparHtml(total)}</strong>. El PDF va adjunto.</p><p style="color:#6b7280;font-size:13px">${escaparHtml(aviso)}<br>Comprobante de demostración, sin validez fiscal.</p>`,
        adjuntos: [{ nombre: nombrePdf(c), contenido: await generarPdf(c) }],
      });
      await enCuenta(a, (trx) =>
        trx
          .updateTable('comprobantes')
          .set({ enviado_el: sql<Date>`now()`, enviado_a: destino })
          .where('id', '=', id)
          .execute(),
      );
      return { enviadoA: destino };
    },
  };
}

export type FacturacionService = ReturnType<typeof createFacturacionService>;
