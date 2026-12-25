import {
  ARCHIVO_MAX_BYTES,
  gastoSchema,
  revisionGastoSchema,
  type Gasto,
  type Rol,
} from '@quixote/shared';
import { sql } from 'kysely';
import type { z } from 'zod';
import { guardarArchivo, nombreSeguro, tipoReal, type AlmacenObjetos } from '../archivos.js';
import { withTenant, type Db } from '../db/index.js';
import { AppError } from '../http/errors.js';
import type { Actor } from '../negocio/servicio.js';

const noExiste = (que: string) => new AppError(404, 'no_existe', `No existe ${que}.`);
const invalido = (mensaje: string) => new AppError(400, 'datos_invalidos', mensaje);
const sinPermiso = (mensaje = 'Tu rol no puede hacer esto.') =>
  new AppError(403, 'sin_permiso', mensaje);

/** Aprueban cualquier gasto y marcan reintegros; sus propios gastos quedan aprobados al cargarlos. */
const administra = (rol: Rol) => rol === 'duenio' || rol === 'administrador' || rol === 'finanzas';
/** El líder y el miembro ven solo lo suyo (y el líder, los gastos de sus proyectos). */
const verTodo = (rol: Rol) => rol !== 'lider' && rol !== 'miembro';

/** P5 · Gastos y reintegros, con el comprobante en el almacenamiento de archivos. */
export function createGastosService(db: Db, almacen: AlmacenObjetos | null) {
  const enCuenta = <T>(a: Actor, fn: (trx: Db) => Promise<T>) => withTenant(db, a.tenantId, fn);

  function listado(trx: Db, a: Actor) {
    return trx
      .selectFrom('gastos as g')
      .innerJoin('usuarios as u', 'u.id', 'g.usuario_id')
      .leftJoin('proyectos as p', 'p.id', 'g.proyecto_id')
      .leftJoin('archivos as a', 'a.id', 'g.archivo_id')
      .selectAll('g')
      .select(['u.nombre as usuario', 'p.nombre as proyecto', 'a.nombre as archivo'])
      .select(
        sql<boolean>`exists (select 1 from gastos d where d.id <> g.id
          and lower(d.proveedor) = lower(g.proveedor) and d.fecha = g.fecha and d.total = g.total)`.as(
          'duplicado',
        ),
      )
      .$if(a.rol === 'miembro', (q) => q.where('g.usuario_id', '=', a.usuarioId))
      .$if(a.rol === 'lider', (q) =>
        q.where((eb) =>
          eb.or([eb('g.usuario_id', '=', a.usuarioId), eb('p.lider_id', '=', a.usuarioId)]),
        ),
      );
  }

  type Fila = Awaited<ReturnType<ReturnType<typeof listado>['executeTakeFirstOrThrow']>>;

  const aGasto = (f: Fila): Gasto => ({
    id: f.id,
    fecha: f.fecha,
    proveedor: f.proveedor,
    cuit: f.cuit,
    descripcion: f.descripcion,
    categoria: f.categoria,
    moneda: f.moneda,
    neto: f.neto,
    iva: f.iva,
    total: f.total,
    proyecto: f.proyecto_id && f.proyecto ? { id: f.proyecto_id, nombre: f.proyecto } : null,
    refacturable: f.refacturable,
    refacturarComo: f.refacturar_como,
    facturadoEn: f.comprobante_id,
    pagadoPor: f.pagado_por,
    usuario: { id: f.usuario_id, nombre: f.usuario },
    estado: f.estado,
    motivoRechazo: f.motivo_rechazo,
    reintegro: f.reintegro,
    reintegradoEl: f.reintegrado_el ? f.reintegrado_el.toISOString() : null,
    archivo: f.archivo_id && f.archivo ? { id: f.archivo_id, nombre: f.archivo } : null,
    posibleDuplicado: f.duplicado,
  });

  async function uno(trx: Db, a: Actor, id: string) {
    const f = await listado(trx, a).where('g.id', '=', id).executeTakeFirst();
    if (!f) throw noExiste('el gasto');
    return f;
  }

  /** El gasto bloqueado hasta el fin de la transacción: editar, borrar y revisar no se pisan. */
  async function paraCambiar(trx: Db, a: Actor, id: string) {
    await trx.selectFrom('gastos').select('id').where('id', '=', id).forUpdate().execute();
    return uno(trx, a, id);
  }

  /** El líder y el miembro asignan gastos solo a proyectos en los que participan. */
  async function validarProyecto(trx: Db, a: Actor, proyectoId: string | null | undefined) {
    if (!proyectoId) return;
    const p = await trx
      .selectFrom('proyectos as p')
      .select('p.id')
      .where('p.id', '=', proyectoId)
      .$if(!verTodo(a.rol), (q) =>
        q.where((eb) =>
          eb.or([
            eb('p.lider_id', '=', a.usuarioId),
            eb.exists(
              eb
                .selectFrom('proyecto_miembros as m')
                .select('m.proyecto_id')
                .whereRef('m.proyecto_id', '=', 'p.id')
                .where('m.usuario_id', '=', a.usuarioId),
            ),
          ]),
        ),
      )
      .executeTakeFirst();
    if (!p) throw invalido('El proyecto no existe o no participás de él.');
  }

  /** Cada uno adjunta lo que subió; quien ve todos los gastos, cualquiera de la cuenta. */
  async function validarArchivo(
    trx: Db,
    a: Actor,
    archivoId: string | null | undefined,
    actual: string | null = null,
  ) {
    if (!archivoId || archivoId === actual) return;
    const ar = await trx
      .selectFrom('archivos')
      .select('id')
      .where('id', '=', archivoId)
      .$if(!verTodo(a.rol), (q) => q.where('creado_por', '=', a.usuarioId))
      .executeTakeFirst();
    if (!ar) throw invalido('El comprobante adjunto no existe.');
  }

  /** ¿Puede este actor aprobar o rechazar el gasto? */
  function puedeRevisar(a: Actor, f: Fila, liderDelProyecto: string | null) {
    if (administra(a.rol)) return true;
    return a.rol === 'lider' && liderDelProyecto === a.usuarioId && f.usuario_id !== a.usuarioId;
  }

  async function liderDe(trx: Db, proyectoId: string | null) {
    if (!proyectoId) return null;
    const p = await trx
      .selectFrom('proyectos')
      .select('lider_id')
      .where('id', '=', proyectoId)
      .executeTakeFirst();
    return p?.lider_id ?? null;
  }

  const columnas = (input: z.output<typeof gastoSchema>) => ({
    fecha: input.fecha,
    proveedor: input.proveedor,
    cuit: input.cuit ?? null,
    descripcion: input.descripcion,
    categoria: input.categoria,
    moneda: input.moneda,
    neto: input.neto,
    iva: input.iva,
    proyecto_id: input.proyectoId ?? null,
    refacturable: input.refacturable,
    refacturar_como: input.refacturarComo,
    pagado_por: input.pagadoPor,
    archivo_id: input.archivoId ?? null,
  });

  return {
    async gastos(a: Actor): Promise<Gasto[]> {
      const filas = await enCuenta(a, (trx) =>
        listado(trx, a)
          .orderBy('g.fecha', 'desc')
          .orderBy('g.creado_el', 'desc')
          .limit(500)
          .execute(),
      );
      return filas.map(aGasto);
    },

    async crear(a: Actor, input: z.output<typeof gastoSchema>): Promise<Gasto> {
      return enCuenta(a, async (trx) => {
        await validarProyecto(trx, a, input.proyectoId);
        await validarArchivo(trx, a, input.archivoId);
        const auto = administra(a.rol);
        const { id } = await trx
          .insertInto('gastos')
          .values({
            tenant_id: a.tenantId,
            usuario_id: a.usuarioId,
            ...columnas(input),
            estado: auto ? 'aprobado' : 'pendiente',
            revisado_por: auto ? a.usuarioId : null,
            revisado_el: auto ? sql<Date>`now()` : null,
            reintegro: auto && input.pagadoPor === 'empleado' ? 'pendiente' : 'no_corresponde',
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return aGasto(await uno(trx, a, id));
      });
    },

    /** Se edita mientras está pendiente (o rechazado): quien lo cargó o administración. */
    async editar(a: Actor, id: string, input: z.output<typeof gastoSchema>): Promise<Gasto> {
      return enCuenta(a, async (trx) => {
        const f = await paraCambiar(trx, a, id);
        if (f.usuario_id !== a.usuarioId && !administra(a.rol)) throw sinPermiso();
        if (f.estado === 'aprobado') {
          throw new AppError(409, 'gasto_aprobado', 'Un gasto aprobado ya no se cambia.');
        }
        await validarProyecto(trx, a, input.proyectoId);
        await validarArchivo(trx, a, input.archivoId, f.archivo_id);
        await trx
          .updateTable('gastos')
          .set({ ...columnas(input), estado: 'pendiente', motivo_rechazo: null })
          .where('id', '=', id)
          .execute();
        return aGasto(await uno(trx, a, id));
      });
    },

    async borrar(a: Actor, id: string): Promise<void> {
      await enCuenta(a, async (trx) => {
        const f = await paraCambiar(trx, a, id);
        if (f.usuario_id !== a.usuarioId && !administra(a.rol)) throw sinPermiso();
        if (f.estado === 'aprobado') {
          throw new AppError(409, 'gasto_aprobado', 'Un gasto aprobado no se borra.');
        }
        await trx.deleteFrom('gastos').where('id', '=', id).execute();
      });
    },

    /** Aprueba o rechaza: administración cualquiera; el líder, los de sus proyectos (no los suyos). */
    async revisar(
      a: Actor,
      id: string,
      input: z.output<typeof revisionGastoSchema>,
    ): Promise<Gasto> {
      return enCuenta(a, async (trx) => {
        const f = await paraCambiar(trx, a, id);
        if (!puedeRevisar(a, f, await liderDe(trx, f.proyecto_id))) {
          throw sinPermiso('Este gasto lo aprueba el líder del proyecto o administración.');
        }
        if (f.estado !== 'pendiente') {
          throw new AppError(409, 'ya_revisado', 'El gasto ya fue revisado.');
        }
        await trx
          .updateTable('gastos')
          .set({
            estado: input.aprobar ? 'aprobado' : 'rechazado',
            motivo_rechazo: input.aprobar ? null : (input.motivo ?? null),
            revisado_por: a.usuarioId,
            revisado_el: sql<Date>`now()`,
            reintegro:
              input.aprobar && f.pagado_por === 'empleado' ? 'pendiente' : 'no_corresponde',
          })
          .where('id', '=', id)
          .execute();
        return aGasto(await uno(trx, a, id));
      });
    },

    /** Marca reintegrado lo que un empleado pagó de su bolsillo. */
    async reintegrar(a: Actor, id: string): Promise<Gasto> {
      return enCuenta(a, async (trx) => {
        if (!administra(a.rol)) throw sinPermiso('Los reintegros los marca administración.');
        const r = await trx
          .updateTable('gastos')
          .set({ reintegro: 'reintegrado', reintegrado_el: sql<Date>`now()` })
          .where('id', '=', id)
          .where('estado', '=', 'aprobado')
          .where('reintegro', '=', 'pendiente')
          .returning('id')
          .executeTakeFirst();
        if (!r)
          throw new AppError(409, 'sin_reintegro', 'Este gasto no tiene reintegro pendiente.');
        return aGasto(await uno(trx, a, id));
      });
    },

    /** Sube el comprobante: a Neon Storage si está configurado; si no, a la base. */
    async subirArchivo(
      a: Actor,
      archivo: { nombre: string; contenido: Buffer },
    ): Promise<{ id: string; nombre: string }> {
      if (archivo.contenido.length === 0 || archivo.contenido.length > ARCHIVO_MAX_BYTES) {
        throw invalido('El archivo tiene que pesar entre 1 byte y 5 MB.');
      }
      const tipo = tipoReal(archivo.contenido);
      if (!tipo) throw invalido('Solo se aceptan fotos (JPG, PNG o WebP) y PDF.');
      const nombre = nombreSeguro(archivo.nombre, 'comprobante');
      const id = await enCuenta(a, (trx) =>
        guardarArchivo(trx, almacen, a, 'gastos', { nombre, tipo, contenido: archivo.contenido }),
      );
      return { id, nombre };
    },

    /**
     * Para ver un comprobante: enlace firmado de Neon Storage o los bytes guardados en la base.
     * El líder y el miembro ven los que subieron o los de gastos que pueden ver.
     */
    async archivo(
      a: Actor,
      id: string,
    ): Promise<{ nombre: string; tipo: string; url?: string; contenido?: Buffer }> {
      const ar = await enCuenta(a, async (trx) => {
        const fila = await trx
          .selectFrom('archivos')
          .select(['nombre', 'tipo', 'clave', 'contenido', 'creado_por'])
          .where('id', '=', id)
          .executeTakeFirst();
        if (!fila) throw noExiste('el archivo');
        if (!verTodo(a.rol) && fila.creado_por !== a.usuarioId) {
          const visible = await listado(trx, a).where('g.archivo_id', '=', id).executeTakeFirst();
          if (!visible) throw noExiste('el archivo');
        }
        return fila;
      });
      if (ar.clave) {
        if (!almacen)
          throw new AppError(503, 'sin_almacen', 'El almacenamiento no está configurado.');
        return {
          nombre: ar.nombre,
          tipo: ar.tipo,
          url: await almacen.enlace(ar.clave, ar.tipo, ar.nombre),
        };
      }
      return { nombre: ar.nombre, tipo: ar.tipo, contenido: ar.contenido ?? Buffer.alloc(0) };
    },
  };
}

export type GastosService = ReturnType<typeof createGastosService>;
