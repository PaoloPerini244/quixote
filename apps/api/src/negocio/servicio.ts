import {
  clienteSchema,
  empresaSchema,
  hitoSchema,
  horaSchema,
  inicioSemana,
  letrasPara,
  presupuestoSchema,
  proyectoSchema,
  puede,
  servicioSchema,
  sumarDias,
  tareaSchema,
  consumo,
  cronometroSchema,
  type Cliente,
  type Cronometro,
  type EstadoPresupuesto,
  type EstadoProyecto,
  type Hora,
  type Presupuesto,
  type ProyectoDetalle,
  type ProyectoResumen,
  type PuestaEnMarcha,
  type Rol,
  type Servicio,
} from '@quixote/shared';
import { sql, type ExpressionBuilder } from 'kysely';
import type { z } from 'zod';
import { withTenant, type Db } from '../db/index.js';
import type { Database } from '../db/types.js';
import { AppError } from '../http/errors.js';

/** Quién hace el pedido: el usuario en uso (el de «ver como», si está activo) y su rol. */
export interface Actor {
  tenantId: string;
  usuarioId: string;
  rol: Rol;
}

/** El líder y el miembro ven solo los proyectos (y las horas) en los que participan. */
const verTodo = (rol: Rol) => rol !== 'lider' && rol !== 'miembro';

const noExiste = (que: string) => new AppError(404, 'no_existe', `No existe ${que}.`);
const sinPermiso = (mensaje = 'Tu rol no puede hacer esto.') =>
  new AppError(403, 'sin_permiso', mensaje);

/** Código de Postgres de una violación de unicidad. */
const esDuplicado = (err: unknown) => (err as { code?: string } | null)?.code === '23505';

type EB = ExpressionBuilder<Database, 'proyectos'>;

/** Condición «el actor participa del proyecto» (líder o miembro), para los roles con alcance. */
function participa(eb: EB, usuarioId: string) {
  return eb.or([
    eb('proyectos.lider_id', '=', usuarioId),
    eb.exists(
      eb
        .selectFrom('proyecto_miembros as m')
        .select('m.proyecto_id')
        .whereRef('m.proyecto_id', '=', 'proyectos.id')
        .where('m.usuario_id', '=', usuarioId),
    ),
  ]);
}

/** El miembro del equipo no ve tarifas ni montos de facturación (🧭 Guía › Roles). */
const veMontos = (rol: Actor['rol']) => rol !== 'miembro';

export function createNegocioService(db: Db) {
  const enCuenta = <T>(a: Actor, fn: (trx: Db) => Promise<T>) => withTenant(db, a.tenantId, fn);

  /** Proyecto visible para el actor, o 404 (no se distingue «no existe» de «no es tuyo»). */
  async function proyectoVisible(trx: Db, a: Actor, id: string) {
    const p = await trx
      .selectFrom('proyectos')
      .selectAll()
      .where('id', '=', id)
      .$if(!verTodo(a.rol), (q) => q.where((eb) => participa(eb, a.usuarioId)))
      .executeTakeFirst();
    if (!p) throw noExiste('el proyecto');
    return p;
  }

  async function proyectoEditable(trx: Db, a: Actor, id: string) {
    const p = await proyectoVisible(trx, a, id);
    if (!verTodo(a.rol) && p.lider_id !== a.usuarioId) {
      throw sinPermiso('Solo el líder del proyecto puede cambiarlo.');
    }
    return p;
  }

  async function resumenes(trx: Db, a: Actor, soloId?: string): Promise<ProyectoResumen[]> {
    const filas = await trx
      .selectFrom('proyectos')
      .innerJoin('clientes as c', 'c.id', 'proyectos.cliente_id')
      .leftJoin('usuarios as l', 'l.id', 'proyectos.lider_id')
      .select((eb) => [
        'proyectos.id',
        'proyectos.nombre',
        'proyectos.tipo_facturacion',
        'proyectos.estado',
        'proyectos.origen',
        'proyectos.presupuesto_horas',
        'proyectos.presupuesto_monto',
        'proyectos.fecha_fin',
        'c.id as cliente_id',
        'c.nombre as cliente_nombre',
        'l.id as lider_id',
        'l.nombre as lider_nombre',
        eb
          .selectFrom('horas as h')
          .select((e) => e.fn.coalesce(e.fn.sum<number>('h.minutos'), e.lit(0)).as('m'))
          .whereRef('h.proyecto_id', '=', 'proyectos.id')
          .where('h.estado', '!=', 'rechazada')
          .as('minutos'),
      ])
      .$if(!verTodo(a.rol), (q) => q.where((eb) => participa(eb, a.usuarioId)))
      .$if(soloId !== undefined, (q) => q.where('proyectos.id', '=', soloId ?? ''))
      .orderBy('proyectos.creado_el', 'desc')
      .execute();
    return filas.map((p) => {
      const horasUsadas = Math.round(((p.minutos ?? 0) / 60) * 100) / 100;
      return {
        id: p.id,
        nombre: p.nombre,
        cliente: { id: p.cliente_id, nombre: p.cliente_nombre },
        tipoFacturacion: p.tipo_facturacion,
        estado: p.estado,
        origen: p.origen,
        lider: p.lider_id && p.lider_nombre ? { id: p.lider_id, nombre: p.lider_nombre } : null,
        presupuestoHoras: p.presupuesto_horas,
        presupuestoMonto: veMontos(a.rol) ? p.presupuesto_monto : null,
        horasUsadas,
        consumo: consumo(horasUsadas, p.presupuesto_horas),
        fechaFin: p.fecha_fin,
      };
    });
  }

  async function tareasDeServicio(trx: Db, servicioId: string | undefined | null) {
    if (!servicioId) return { tareas: [] as string[], tarifa: null };
    const s = await trx
      .selectFrom('servicios')
      .select(['tareas_sugeridas', 'tarifa_hora'])
      .where('id', '=', servicioId)
      .executeTakeFirst();
    if (!s) throw noExiste('el servicio');
    return { tareas: s.tareas_sugeridas, tarifa: s.tarifa_hora };
  }

  async function insertarTareas(trx: Db, tenantId: string, proyectoId: string, nombres: string[]) {
    if (nombres.length === 0) return;
    await trx
      .insertInto('tareas')
      .values(
        nombres.map((nombre, i) => ({
          tenant_id: tenantId,
          proyecto_id: proyectoId,
          nombre,
          orden: i + 1,
        })),
      )
      .execute();
  }

  async function presupuestos(trx: Db, soloId?: string): Promise<Presupuesto[]> {
    const filas = await trx
      .selectFrom('presupuestos as p')
      .innerJoin('clientes as c', 'c.id', 'p.cliente_id')
      .leftJoin('proyectos as pr', 'pr.presupuesto_id', 'p.id')
      .select([
        'p.id',
        'p.numero',
        'p.titulo',
        'p.tipo_facturacion',
        'p.servicio_id',
        'p.horas_estimadas',
        'p.estado',
        'p.valido_hasta',
        'c.id as cliente_id',
        'c.nombre as cliente_nombre',
        'pr.id as proyecto_id',
      ])
      .$if(soloId !== undefined, (q) => q.where('p.id', '=', soloId ?? ''))
      .orderBy('p.numero', 'desc')
      .execute();
    const items = filas.length
      ? await trx
          .selectFrom('presupuesto_items')
          .select(['presupuesto_id', 'descripcion', 'cantidad', 'precio_unitario'])
          .where(
            'presupuesto_id',
            'in',
            filas.map((f) => f.id),
          )
          .orderBy('orden')
          .execute()
      : [];
    return filas.map((p) => {
      const propios = items
        .filter((i) => i.presupuesto_id === p.id)
        .map((i) => ({
          descripcion: i.descripcion,
          cantidad: i.cantidad,
          precioUnitario: i.precio_unitario,
        }));
      return {
        id: p.id,
        numero: p.numero,
        cliente: { id: p.cliente_id, nombre: p.cliente_nombre },
        titulo: p.titulo,
        tipoFacturacion: p.tipo_facturacion,
        servicioId: p.servicio_id,
        horasEstimadas: p.horas_estimadas,
        estado: p.estado,
        validoHasta: p.valido_hasta,
        total:
          Math.round(propios.reduce((s, i) => s + i.cantidad * i.precioUnitario, 0) * 100) / 100,
        proyectoId: p.proyecto_id,
        items: propios,
      };
    });
  }

  /** Tarifa de una persona en un proyecto: la suya si la tiene, si no la del proyecto. */
  async function tarifaEn(
    trx: Db,
    proyecto: { id: string; tarifa_hora: number | null },
    usuarioId: string,
  ) {
    const m = await trx
      .selectFrom('proyecto_miembros')
      .select('tarifa_hora')
      .where('proyecto_id', '=', proyecto.id)
      .where('usuario_id', '=', usuarioId)
      .executeTakeFirst();
    return m?.tarifa_hora ?? proyecto.tarifa_hora ?? 0;
  }

  async function validarTarea(trx: Db, proyectoId: string, tareaId: string | undefined) {
    if (!tareaId) return;
    const t = await trx
      .selectFrom('tareas')
      .select('id')
      .where('id', '=', tareaId)
      .where('proyecto_id', '=', proyectoId)
      .executeTakeFirst();
    if (!t) throw new AppError(400, 'datos_invalidos', 'La tarea no es de ese proyecto.');
  }

  /** Bloquea el registro: enviarlo o aprobarlo mientras se edita no se puede pisar. */
  async function horaPropiaEditable(trx: Db, a: Actor, id: string) {
    const h = await trx
      .selectFrom('horas')
      .select(['id', 'estado', 'usuario_id'])
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (!h || h.usuario_id !== a.usuarioId) throw noExiste('el registro de horas');
    if (h.estado === 'enviada' || h.estado === 'aprobada') {
      throw new AppError(409, 'hora_cerrada', 'Las horas enviadas o aprobadas no se cambian.');
    }
    return h;
  }

  return {
    // --- P0 · Puesta en marcha --------------------------------------------------------------
    async puestaEnMarcha(a: Actor): Promise<PuestaEnMarcha> {
      return enCuenta(a, async (trx) => {
        const e = await trx.selectFrom('empresas').selectAll().executeTakeFirst();
        const cuenta = (t: 'servicios' | 'clientes' | 'usuarios' | 'cuentas_fondos') =>
          trx
            .selectFrom(t)
            .select((eb) => eb.fn.countAll<number>().as('n'))
            .executeTakeFirstOrThrow()
            .then((r) => r.n);
        const [servicios, clientes, usuarios, cuentasFondos, talonarios] = await Promise.all([
          cuenta('servicios'),
          cuenta('clientes'),
          cuenta('usuarios'),
          cuenta('cuentas_fondos'),
          trx
            .selectFrom('talonarios')
            .select((eb) => eb.fn.countAll<number>().as('n'))
            .where('activo', '=', true)
            .executeTakeFirstOrThrow()
            .then((r) => r.n),
        ]);
        const pasos: PuestaEnMarcha['pasos'] = [
          {
            clave: 'empresa',
            titulo: 'Datos de la empresa',
            hecho: Boolean(e?.cuit && e.domicilio),
          },
          { clave: 'iva', titulo: 'Condición frente al IVA', hecho: Boolean(e?.condicion_iva) },
          { clave: 'talonario', titulo: 'Talonario de numeración', hecho: talonarios > 0 },
          { clave: 'cuentas', titulo: 'Cuentas de banco y cajas', hecho: cuentasFondos > 0 },
          { clave: 'tarifas', titulo: 'Tarifas y servicios', hecho: servicios > 0 },
          { clave: 'clientes', titulo: 'Clientes', hecho: clientes > 0 },
          { clave: 'equipo', titulo: 'Equipo', hecho: usuarios > 1 },
        ];
        const disponibles = pasos.filter((p) => !p.proximo);
        return {
          empresa: e
            ? {
                razonSocial: e.razon_social,
                cuit: e.cuit,
                domicilio: e.domicilio,
                condicionIva: e.condicion_iva,
                letras: e.condicion_iva ? letrasPara(e.condicion_iva) : [],
              }
            : null,
          pasos,
          avance: disponibles.filter((p) => p.hecho).length / disponibles.length,
        };
      });
    },

    async guardarEmpresa(a: Actor, input: z.output<typeof empresaSchema>): Promise<void> {
      const fila = {
        razon_social: input.razonSocial,
        cuit: input.cuit ?? null,
        domicilio: input.domicilio ?? null,
        condicion_iva: input.condicionIva,
      };
      await enCuenta(a, (trx) =>
        trx
          .insertInto('empresas')
          .values({ tenant_id: a.tenantId, ...fila })
          .onConflict((oc) =>
            oc.column('tenant_id').doUpdateSet({ ...fila, actualizado_el: sql<Date>`now()` }),
          )
          .execute(),
      );
    },

    async servicios(a: Actor): Promise<Servicio[]> {
      const filas = await enCuenta(a, (trx) =>
        trx.selectFrom('servicios').selectAll().orderBy('nombre').execute(),
      );
      return filas.map((s) => ({
        id: s.id,
        nombre: s.nombre,
        tarifaHora: s.tarifa_hora,
        tareasSugeridas: s.tareas_sugeridas,
        activo: s.activo,
      }));
    },

    async guardarServicio(
      a: Actor,
      input: z.output<typeof servicioSchema>,
      id?: string,
    ): Promise<{ id: string }> {
      const fila = {
        nombre: input.nombre,
        tarifa_hora: input.tarifaHora,
        tareas_sugeridas: input.tareasSugeridas,
        activo: input.activo,
      };
      return enCuenta(a, async (trx) => {
        const r = id
          ? await trx
              .updateTable('servicios')
              .set(fila)
              .where('id', '=', id)
              .returning('id')
              .executeTakeFirst()
          : await trx
              .insertInto('servicios')
              .values({ tenant_id: a.tenantId, ...fila })
              .returning('id')
              .executeTakeFirst();
        if (!r) throw noExiste('el servicio');
        return r;
      });
    },

    // --- Clientes ---------------------------------------------------------------------------
    async clientes(a: Actor): Promise<Cliente[]> {
      const filas = await enCuenta(a, (trx) =>
        trx
          .selectFrom('clientes as c')
          .select((eb) => [
            'c.id',
            'c.nombre',
            'c.cuit',
            'c.condicion_iva',
            'c.email',
            'c.telefono',
            'c.domicilio',
            eb
              .selectFrom('proyectos as p')
              .select((e) => e.fn.countAll<number>().as('n'))
              .whereRef('p.cliente_id', '=', 'c.id')
              .as('proyectos'),
          ])
          .orderBy('c.nombre')
          .execute(),
      );
      return filas.map((c) => ({
        id: c.id,
        nombre: c.nombre,
        cuit: c.cuit,
        condicionIva: c.condicion_iva,
        email: c.email,
        telefono: c.telefono,
        domicilio: c.domicilio,
        proyectos: c.proyectos ?? 0,
      }));
    },

    async guardarCliente(
      a: Actor,
      input: z.output<typeof clienteSchema>,
      id?: string,
    ): Promise<{ id: string }> {
      const fila = {
        nombre: input.nombre,
        cuit: input.cuit ?? null,
        condicion_iva: input.condicionIva,
        email: input.email ?? null,
        telefono: input.telefono ?? null,
        domicilio: input.domicilio ?? null,
      };
      try {
        return await enCuenta(a, async (trx) => {
          const r = id
            ? await trx
                .updateTable('clientes')
                .set(fila)
                .where('id', '=', id)
                .returning('id')
                .executeTakeFirst()
            : await trx
                .insertInto('clientes')
                .values({ tenant_id: a.tenantId, ...fila })
                .returning('id')
                .executeTakeFirst();
          if (!r) throw noExiste('el cliente');
          return r;
        });
      } catch (err) {
        if (esDuplicado(err))
          throw new AppError(409, 'cuit_repetido', 'Ya hay un cliente con ese CUIT.');
        throw err;
      }
    },

    /** Importa clientes (CSV ya leído en la web). Los CUIT repetidos se saltean. */
    async importarClientes(
      a: Actor,
      clientes: z.output<typeof clienteSchema>[],
    ): Promise<{ importados: number; salteados: number }> {
      const r = await enCuenta(a, (trx) =>
        trx
          .insertInto('clientes')
          .values(
            clientes.map((c) => ({
              tenant_id: a.tenantId,
              nombre: c.nombre,
              cuit: c.cuit ?? null,
              condicion_iva: c.condicionIva,
              email: c.email ?? null,
              telefono: c.telefono ?? null,
              domicilio: c.domicilio ?? null,
              origen: 'csv' as const,
            })),
          )
          .onConflict((oc) =>
            oc.columns(['tenant_id', 'cuit']).where('cuit', 'is not', null).doNothing(),
          )
          .returning('id')
          .execute(),
      );
      return { importados: r.length, salteados: clientes.length - r.length };
    },

    // --- P1 · Presupuestos ------------------------------------------------------------------
    async presupuestos(a: Actor): Promise<Presupuesto[]> {
      return enCuenta(a, (trx) => presupuestos(trx));
    },

    async crearPresupuesto(
      a: Actor,
      input: z.output<typeof presupuestoSchema>,
    ): Promise<{ id: string }> {
      return enCuenta(a, async (trx) => {
        // Numeración propia por cuenta; el bloqueo evita que dos altas tomen el mismo número.
        await sql`select pg_advisory_xact_lock(hashtext(${`presupuestos:${a.tenantId}`}))`.execute(
          trx,
        );
        const { n } = await trx
          .selectFrom('presupuestos')
          .select((eb) => eb.fn.coalesce(eb.fn.max('numero'), eb.lit(0)).as('n'))
          .executeTakeFirstOrThrow();
        const p = await trx
          .insertInto('presupuestos')
          .values({
            tenant_id: a.tenantId,
            numero: n + 1,
            cliente_id: input.clienteId,
            titulo: input.titulo,
            tipo_facturacion: input.tipoFacturacion,
            servicio_id: input.servicioId ?? null,
            horas_estimadas: input.horasEstimadas ?? null,
            valido_hasta: input.validoHasta ?? null,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await trx
          .insertInto('presupuesto_items')
          .values(
            input.items.map((i, orden) => ({
              tenant_id: a.tenantId,
              presupuesto_id: p.id,
              orden: orden + 1,
              descripcion: i.descripcion,
              cantidad: i.cantidad,
              precio_unitario: i.precioUnitario,
            })),
          )
          .execute();
        return p;
      });
    },

    async cambiarEstadoPresupuesto(
      a: Actor,
      id: string,
      estado: Exclude<EstadoPresupuesto, 'aceptado'>,
    ): Promise<void> {
      await enCuenta(a, async (trx) => {
        const r = await trx
          .updateTable('presupuestos')
          .set({ estado })
          .where('id', '=', id)
          .where('estado', '!=', 'aceptado')
          .executeTakeFirst();
        if (r.numUpdatedRows === 0n) {
          throw new AppError(
            409,
            'presupuesto_cerrado',
            'El presupuesto no existe o ya fue aceptado.',
          );
        }
      });
    },

    /** P1: aceptar un presupuesto crea el proyecto con su cliente, monto, horas y tareas. */
    async aceptarPresupuesto(a: Actor, id: string): Promise<{ proyectoId: string }> {
      return enCuenta(a, async (trx) => {
        const [p] = await presupuestos(trx, id);
        if (!p) throw noExiste('el presupuesto');
        if (p.estado === 'aceptado' || p.estado === 'rechazado') {
          throw new AppError(409, 'presupuesto_cerrado', 'El presupuesto ya está cerrado.');
        }
        // Condicionado al estado: si a la vez alguien lo acepta o lo rechaza, gana uno solo.
        const r = await trx
          .updateTable('presupuestos')
          .set({ estado: 'aceptado' })
          .where('id', '=', id)
          .where('estado', 'not in', ['aceptado', 'rechazado'])
          .executeTakeFirst();
        if (r.numUpdatedRows === 0n) {
          throw new AppError(409, 'presupuesto_cerrado', 'El presupuesto ya está cerrado.');
        }
        const servicio = await tareasDeServicio(trx, p.servicioId);
        const proyecto = await trx
          .insertInto('proyectos')
          .values({
            tenant_id: a.tenantId,
            cliente_id: p.cliente.id,
            nombre: p.titulo,
            tipo_facturacion: p.tipoFacturacion,
            presupuesto_horas: p.horasEstimadas,
            presupuesto_monto: p.total,
            tarifa_hora: servicio.tarifa,
            origen: 'presupuesto',
            presupuesto_id: p.id,
            lider_id: a.rol === 'lider' ? a.usuarioId : null,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await insertarTareas(trx, a.tenantId, proyecto.id, servicio.tareas);
        return { proyectoId: proyecto.id };
      });
    },

    // --- P1 · Proyectos ---------------------------------------------------------------------
    async proyectos(a: Actor): Promise<ProyectoResumen[]> {
      return enCuenta(a, (trx) => resumenes(trx, a));
    },

    async proyecto(a: Actor, id: string): Promise<ProyectoDetalle> {
      return enCuenta(a, async (trx) => {
        const p = await proyectoVisible(trx, a, id);
        const [resumen] = await resumenes(trx, a, id);
        if (!resumen) throw noExiste('el proyecto');
        const [miembros, tareas, hitos] = await Promise.all([
          trx
            .selectFrom('proyecto_miembros as m')
            .innerJoin('usuarios as u', 'u.id', 'm.usuario_id')
            .select(['m.usuario_id', 'u.nombre', 'm.tarifa_hora'])
            .where('m.proyecto_id', '=', id)
            .orderBy('u.nombre')
            .execute(),
          trx
            .selectFrom('tareas')
            .select(['id', 'nombre', 'horas_estimadas', 'hecha'])
            .where('proyecto_id', '=', id)
            .orderBy('orden')
            .execute(),
          trx
            .selectFrom('hitos')
            .select(['id', 'nombre', 'monto', 'fecha', 'estado'])
            .where('proyecto_id', '=', id)
            .orderBy('fecha')
            .execute(),
        ]);
        return {
          ...resumen,
          tarifaHora: veMontos(a.rol) ? p.tarifa_hora : null,
          fechaInicio: p.fecha_inicio,
          presupuestoId: p.presupuesto_id,
          miembros: miembros.map((m) => ({
            usuarioId: m.usuario_id,
            nombre: m.nombre,
            tarifaHora: veMontos(a.rol) ? m.tarifa_hora : null,
          })),
          tareas: tareas.map((t) => ({
            id: t.id,
            nombre: t.nombre,
            horasEstimadas: t.horas_estimadas,
            hecha: t.hecha,
          })),
          hitos: hitos.map((h) => ({ ...h, monto: veMontos(a.rol) ? h.monto : null })),
          puedeEditar:
            puede(a.rol, 'proyectos', 'editar') && (verTodo(a.rol) || p.lider_id === a.usuarioId),
        };
      });
    },

    async guardarProyecto(
      a: Actor,
      input: z.output<typeof proyectoSchema>,
      id?: string,
    ): Promise<{ id: string }> {
      return enCuenta(a, async (trx) => {
        if (id) await proyectoEditable(trx, a, id);
        const fila = {
          cliente_id: input.clienteId,
          nombre: input.nombre,
          tipo_facturacion: input.tipoFacturacion,
          presupuesto_horas: input.presupuestoHoras ?? null,
          presupuesto_monto: input.presupuestoMonto ?? null,
          tarifa_hora: input.tarifaHora ?? null,
          // El líder que crea un proyecto queda como su líder.
          lider_id: input.liderId ?? (a.rol === 'lider' ? a.usuarioId : null),
          fecha_inicio: input.fechaInicio ?? null,
          fecha_fin: input.fechaFin ?? null,
        };
        let proyectoId: string;
        if (id) {
          await trx.updateTable('proyectos').set(fila).where('id', '=', id).execute();
          await trx.deleteFrom('proyecto_miembros').where('proyecto_id', '=', id).execute();
          proyectoId = id;
        } else {
          const servicio = await tareasDeServicio(trx, input.servicioId);
          const r = await trx
            .insertInto('proyectos')
            .values({
              tenant_id: a.tenantId,
              ...fila,
              tarifa_hora: fila.tarifa_hora ?? servicio.tarifa,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          proyectoId = r.id;
          await insertarTareas(trx, a.tenantId, proyectoId, servicio.tareas);
        }
        if (input.miembros.length) {
          await trx
            .insertInto('proyecto_miembros')
            .values(
              input.miembros.map((m) => ({
                tenant_id: a.tenantId,
                proyecto_id: proyectoId,
                usuario_id: m.usuarioId,
                tarifa_hora: m.tarifaHora ?? null,
              })),
            )
            .onConflict((oc) => oc.columns(['proyecto_id', 'usuario_id']).doNothing())
            .execute();
        }
        return { id: proyectoId };
      });
    },

    async cambiarEstadoProyecto(a: Actor, id: string, estado: EstadoProyecto): Promise<void> {
      await enCuenta(a, async (trx) => {
        await proyectoEditable(trx, a, id);
        await trx.updateTable('proyectos').set({ estado }).where('id', '=', id).execute();
      });
    },

    async agregarTarea(
      a: Actor,
      proyectoId: string,
      input: z.output<typeof tareaSchema>,
    ): Promise<void> {
      await enCuenta(a, async (trx) => {
        await proyectoEditable(trx, a, proyectoId);
        const { n } = await trx
          .selectFrom('tareas')
          .select((eb) => eb.fn.coalesce(eb.fn.max('orden'), eb.lit(0)).as('n'))
          .where('proyecto_id', '=', proyectoId)
          .executeTakeFirstOrThrow();
        await trx
          .insertInto('tareas')
          .values({
            tenant_id: a.tenantId,
            proyecto_id: proyectoId,
            nombre: input.nombre,
            horas_estimadas: input.horasEstimadas ?? null,
            orden: n + 1,
          })
          .execute();
      });
    },

    async marcarTarea(
      a: Actor,
      proyectoId: string,
      tareaId: string,
      hecha: boolean,
    ): Promise<void> {
      await enCuenta(a, async (trx) => {
        await proyectoEditable(trx, a, proyectoId);
        const r = await trx
          .updateTable('tareas')
          .set({ hecha })
          .where('id', '=', tareaId)
          .where('proyecto_id', '=', proyectoId)
          .executeTakeFirst();
        if (r.numUpdatedRows === 0n) throw noExiste('la tarea');
      });
    },

    async agregarHito(
      a: Actor,
      proyectoId: string,
      input: z.output<typeof hitoSchema>,
    ): Promise<void> {
      await enCuenta(a, async (trx) => {
        await proyectoEditable(trx, a, proyectoId);
        await trx
          .insertInto('hitos')
          .values({
            tenant_id: a.tenantId,
            proyecto_id: proyectoId,
            nombre: input.nombre,
            monto: input.monto,
            fecha: input.fecha ?? null,
          })
          .execute();
      });
    },

    /** Un hito cumplido pasa a «Para facturar»; uno ya facturado no vuelve atrás. */
    async marcarHito(
      a: Actor,
      proyectoId: string,
      hitoId: string,
      estado: 'pendiente' | 'cumplido',
    ): Promise<void> {
      await enCuenta(a, async (trx) => {
        await proyectoEditable(trx, a, proyectoId);
        const hito = await trx
          .selectFrom('hitos')
          .select(['estado', 'comprobante_id'])
          .where('id', '=', hitoId)
          .where('proyecto_id', '=', proyectoId)
          .forUpdate()
          .executeTakeFirst();
        if (!hito) throw noExiste('el hito');
        if (hito.estado === 'facturado' || hito.comprobante_id) {
          throw new AppError(409, 'hito_facturado', 'El hito ya está en una factura.');
        }
        await trx.updateTable('hitos').set({ estado }).where('id', '=', hitoId).execute();
      });
    },

    // --- P2 · Horas -------------------------------------------------------------------------
    /**
     * Horas de una semana. `mias`: las del actor. `equipo`: todas (o, para el líder, las de sus
     * proyectos); el miembro no tiene vista de equipo.
     */
    async horas(a: Actor, desde: string, alcance: 'mias' | 'equipo'): Promise<Hora[]> {
      if (alcance === 'equipo' && a.rol === 'miembro') throw sinPermiso();
      const filas = await enCuenta(a, (trx) =>
        trx
          .selectFrom('horas as h')
          .innerJoin('usuarios as u', 'u.id', 'h.usuario_id')
          .innerJoin('proyectos', 'proyectos.id', 'h.proyecto_id')
          .leftJoin('tareas as t', 't.id', 'h.tarea_id')
          .select([
            'h.id',
            'h.fecha',
            'h.minutos',
            'h.descripcion',
            'h.facturable',
            'h.tarifa_hora',
            'h.estado',
            'h.motivo_rechazo',
            'u.id as usuario_id',
            'u.nombre as usuario_nombre',
            'proyectos.id as proyecto_id',
            'proyectos.nombre as proyecto_nombre',
            't.id as tarea_id',
            't.nombre as tarea_nombre',
          ])
          .where('h.fecha', '>=', desde)
          .where('h.fecha', '<', sumarDias(desde, 7))
          .$if(alcance === 'mias', (q) => q.where('h.usuario_id', '=', a.usuarioId))
          .$if(alcance === 'equipo' && a.rol === 'lider', (q) =>
            q.where('proyectos.lider_id', '=', a.usuarioId),
          )
          .orderBy('h.fecha')
          .orderBy('u.nombre')
          .orderBy('h.creado_el')
          .execute(),
      );
      return filas.map((h) => ({
        id: h.id,
        usuario: { id: h.usuario_id, nombre: h.usuario_nombre },
        proyecto: { id: h.proyecto_id, nombre: h.proyecto_nombre },
        tarea: h.tarea_id && h.tarea_nombre ? { id: h.tarea_id, nombre: h.tarea_nombre } : null,
        fecha: h.fecha,
        minutos: h.minutos,
        descripcion: h.descripcion,
        facturable: h.facturable,
        tarifaHora: h.tarifa_hora,
        estado: h.estado,
        motivoRechazo: h.motivo_rechazo,
      }));
    },

    /** Proyectos activos en los que el actor puede cargar horas, con sus tareas abiertas. */
    async paraCargar(a: Actor) {
      return enCuenta(a, async (trx) => {
        const proyectos = await trx
          .selectFrom('proyectos')
          .select(['id', 'nombre'])
          .where('estado', '=', 'activo')
          .$if(!verTodo(a.rol), (q) => q.where((eb) => participa(eb, a.usuarioId)))
          .orderBy('nombre')
          .execute();
        const tareas = proyectos.length
          ? await trx
              .selectFrom('tareas')
              .select(['id', 'nombre', 'proyecto_id'])
              .where(
                'proyecto_id',
                'in',
                proyectos.map((p) => p.id),
              )
              .where('hecha', '=', false)
              .orderBy('orden')
              .execute()
          : [];
        return proyectos.map((p) => ({
          ...p,
          tareas: tareas
            .filter((t) => t.proyecto_id === p.id)
            .map(({ id, nombre }) => ({ id, nombre })),
        }));
      });
    },

    async guardarHora(
      a: Actor,
      input: z.output<typeof horaSchema>,
      id?: string,
    ): Promise<{ id: string }> {
      return enCuenta(a, async (trx) => {
        if (id) await horaPropiaEditable(trx, a, id);
        const p = await proyectoVisible(trx, a, input.proyectoId);
        if (p.estado !== 'activo') {
          throw new AppError(409, 'proyecto_inactivo', 'El proyecto no está activo.');
        }
        await validarTarea(trx, p.id, input.tareaId);
        const fila = {
          proyecto_id: p.id,
          tarea_id: input.tareaId ?? null,
          fecha: input.fecha,
          minutos: input.minutos,
          descripcion: input.descripcion,
          facturable: input.facturable,
          tarifa_hora: await tarifaEn(trx, p, a.usuarioId),
          estado: 'borrador' as const,
          motivo_rechazo: null,
        };
        if (id) {
          await trx.updateTable('horas').set(fila).where('id', '=', id).execute();
          return { id };
        }
        return trx
          .insertInto('horas')
          .values({ tenant_id: a.tenantId, usuario_id: a.usuarioId, ...fila })
          .returning('id')
          .executeTakeFirstOrThrow();
      });
    },

    async borrarHora(a: Actor, id: string): Promise<void> {
      await enCuenta(a, async (trx) => {
        await horaPropiaEditable(trx, a, id);
        await trx.deleteFrom('horas').where('id', '=', id).execute();
      });
    },

    /** Envío semanal: las horas en borrador o rechazadas de esa semana pasan a «enviada».
     *  En el plan Freelancer no hay a quién pedirle aprobación: quedan aprobadas. */
    async enviarSemana(a: Actor, desde: string): Promise<{ enviadas: number }> {
      const lunes = inicioSemana(desde);
      return enCuenta(a, async (trx) => {
        const { plan } = await trx
          .selectFrom('tenants')
          .select('plan')
          .where('id', '=', a.tenantId)
          .executeTakeFirstOrThrow();
        const r = await trx
          .updateTable('horas')
          .set(
            plan === 'freelancer'
              ? { estado: 'aprobada', aprobado_por: a.usuarioId, revisado_el: sql<Date>`now()` }
              : { estado: 'enviada', motivo_rechazo: null },
          )
          .where('usuario_id', '=', a.usuarioId)
          .where('estado', 'in', ['borrador', 'rechazada'])
          .where('fecha', '>=', lunes)
          .where('fecha', '<', sumarDias(lunes, 7))
          .executeTakeFirst();
        return { enviadas: Number(r.numUpdatedRows) };
      });
    },

    /** Aprobar o rechazar horas enviadas. El líder, solo las de sus proyectos. */
    async revisarHoras(
      a: Actor,
      ids: string[],
      aprobar: boolean,
      motivo: string | undefined,
    ): Promise<{ revisadas: number }> {
      if (a.rol === 'miembro') throw sinPermiso('El miembro del equipo no aprueba horas.');
      if (!aprobar && !motivo) {
        throw new AppError(400, 'datos_invalidos', 'Contá por qué se rechazan las horas.');
      }
      return enCuenta(a, async (trx) => {
        const r = await trx
          .updateTable('horas')
          .set({
            estado: aprobar ? 'aprobada' : 'rechazada',
            aprobado_por: aprobar ? a.usuarioId : null,
            revisado_el: sql<Date>`now()`,
            motivo_rechazo: aprobar ? null : (motivo ?? null),
          })
          .where('id', 'in', ids)
          .where('estado', '=', 'enviada')
          .$if(a.rol === 'lider', (q) =>
            q.where('proyecto_id', 'in', (eb) =>
              eb.selectFrom('proyectos').select('id').where('lider_id', '=', a.usuarioId),
            ),
          )
          .executeTakeFirst();
        return { revisadas: Number(r.numUpdatedRows) };
      });
    },

    async cronometro(a: Actor): Promise<Cronometro | null> {
      return enCuenta(a, async (trx) => {
        const c = await trx
          .selectFrom('cronometros as c')
          .innerJoin('proyectos', 'proyectos.id', 'c.proyecto_id')
          .leftJoin('tareas as t', 't.id', 'c.tarea_id')
          .select([
            'c.descripcion',
            'c.facturable',
            'c.iniciado_el',
            'proyectos.id as proyecto_id',
            'proyectos.nombre as proyecto_nombre',
            't.id as tarea_id',
            't.nombre as tarea_nombre',
          ])
          .where('c.usuario_id', '=', a.usuarioId)
          .executeTakeFirst();
        if (!c) return null;
        return {
          proyecto: { id: c.proyecto_id, nombre: c.proyecto_nombre },
          tarea: c.tarea_id && c.tarea_nombre ? { id: c.tarea_id, nombre: c.tarea_nombre } : null,
          descripcion: c.descripcion,
          facturable: c.facturable,
          iniciadoEl: c.iniciado_el.toISOString(),
        };
      });
    },

    async iniciarCronometro(a: Actor, input: z.output<typeof cronometroSchema>): Promise<void> {
      try {
        await enCuenta(a, async (trx) => {
          const p = await proyectoVisible(trx, a, input.proyectoId);
          if (p.estado !== 'activo') {
            throw new AppError(409, 'proyecto_inactivo', 'El proyecto no está activo.');
          }
          await validarTarea(trx, p.id, input.tareaId);
          await trx
            .insertInto('cronometros')
            .values({
              tenant_id: a.tenantId,
              usuario_id: a.usuarioId,
              proyecto_id: p.id,
              tarea_id: input.tareaId ?? null,
              descripcion: input.descripcion,
              facturable: input.facturable,
            })
            .execute();
        });
      } catch (err) {
        if (esDuplicado(err)) {
          throw new AppError(409, 'cronometro_prendido', 'Ya tenés un cronómetro prendido.');
        }
        throw err;
      }
    },

    /** Para el cronómetro y lo vuelve un registro de horas (fecha del día en que empezó). */
    async pararCronometro(
      a: Actor,
      descripcion?: string,
    ): Promise<{ id: string; minutos: number }> {
      return enCuenta(a, async (trx) => {
        const c = await trx
          .deleteFrom('cronometros')
          .where('usuario_id', '=', a.usuarioId)
          .returning([
            'proyecto_id',
            'tarea_id',
            'descripcion',
            'facturable',
            sql<number>`ceil(extract(epoch from now() - iniciado_el) / 60)::int`.as('minutos'),
            sql<string>`(iniciado_el at time zone 'America/Argentina/Buenos_Aires')::date::text`.as(
              'fecha',
            ),
          ])
          .executeTakeFirst();
        if (!c) throw noExiste('un cronómetro prendido');
        const p = await proyectoVisible(trx, a, c.proyecto_id);
        const minutos = Math.min(Math.max(c.minutos, 1), 1440);
        const r = await trx
          .insertInto('horas')
          .values({
            tenant_id: a.tenantId,
            usuario_id: a.usuarioId,
            proyecto_id: p.id,
            tarea_id: c.tarea_id,
            fecha: c.fecha,
            minutos,
            descripcion: descripcion?.trim() || c.descripcion || 'Trabajo con cronómetro',
            facturable: c.facturable,
            tarifa_hora: await tarifaEn(trx, p, a.usuarioId),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return { id: r.id, minutos };
      });
    },

    async descartarCronometro(a: Actor): Promise<void> {
      await enCuenta(a, (trx) =>
        trx.deleteFrom('cronometros').where('usuario_id', '=', a.usuarioId).execute(),
      );
    },
  };
}

export type NegocioService = ReturnType<typeof createNegocioService>;
