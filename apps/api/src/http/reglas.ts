import { ErrorMotor, type DefinicionRegla } from '@paoloperini/motor';
import {
  EXECUTION_STATUSES,
  ruleInputSchema,
  ruleManualRunSchema,
  ruleSimulationSchema,
  ruleStatusSchema,
  type Acceso,
  type Aviso,
  type Modulo,
} from '@quixote/shared';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { withTenant, type Db } from '../db/index.js';
import type { QuixoteMotor } from '../motor/index.js';
import { actorDe, parse } from './acceso.js';
import { AppError } from './errors.js';

export interface ReglasDeps {
  db: Db;
  motor: QuixoteMotor;
  permiso: (modulo: Modulo | null, acceso?: Acceso) => RequestHandler;
}

const executionsQuery = z.object({
  regla: z.uuid().optional(),
  estado: z.enum(EXECUTION_STATUSES).optional(),
});

/** Los errores del motor, en el idioma de la API. */
function traducir(err: unknown): never {
  if (err instanceof ErrorMotor) {
    if (err.codigo === 'no_existe') throw new AppError(404, 'no_existe', err.message);
    if (err.codigo === 'limite_reglas') throw new AppError(403, 'limite_reglas', err.message);
    const detalle = Array.isArray(err.detalles) ? ` ${err.detalles.join(' ')}` : '';
    throw new AppError(400, 'regla_invalida', `${err.message}${detalle}`);
  }
  throw err;
}

/**
 * Reglas del motor (⚡ Automatizaciones e IA): las arman Dueño y Administración (módulo
 * configuración, editar). Los avisos los ve cada persona, los suyos. Todo corre dentro de la cuenta.
 */
export function createReglasRouter({ db, motor, permiso }: ReglasDeps): Router {
  const router = Router();
  const guard = permiso('configuracion', 'editar');
  const id = (req: Request) => parse(z.uuid(), req.params.id);
  const tx = <T>(
    req: Request,
    fn: (trx: Db, tenantId: string, usuarioId: string) => Promise<T>,
  ) => {
    const a = actorDe(req);
    return withTenant(db, a.tenantId, (trx) => fn(trx, a.tenantId, a.usuarioId)).catch(traducir);
  };

  router.get('/reglas/catalogo', guard, (_req, res) => {
    const { entidades, disparadores, acciones, plantillas } = motor.catalogo;
    res.json({
      entidades,
      disparadores,
      acciones: acciones.map(({ clave, etiqueta, entidades: e, params }) => ({
        clave,
        etiqueta,
        entidades: e ?? [],
        params,
      })),
      plantillas: plantillas ?? [],
    });
  });

  router.get('/reglas', guard, async (req, res) => {
    res.json(await tx(req, (trx) => motor.listarReglas(trx)));
  });

  router.post('/reglas', guard, async (req, res) => {
    const input = parse(ruleInputSchema, req.body);
    const reglaId = await tx(req, (trx, orgId, usuarioId) =>
      motor.crearRegla(trx, {
        orgId,
        nombre: input.nombre,
        definicion: input.definicion as DefinicionRegla,
        usuarioId,
        ...(input.plantilla ? { plantilla: input.plantilla } : {}),
      }),
    );
    res.status(201).json({ id: reglaId });
  });

  /** Simular no escribe nada ni cuenta en el cupo: qué haría con un registro y qué habría pasado en 30 días. */
  router.post('/reglas/simular', guard, async (req, res) => {
    const input = parse(ruleSimulationSchema, req.body);
    const orgId = actorDe(req).tenantId;
    const definicion = input.definicion as DefinicionRegla;
    try {
      const [prueba, historia] = await Promise.all([
        input.registroId ? motor.simular(orgId, definicion, input.registroId) : null,
        motor.queHabriaPasado(orgId, definicion),
      ]);
      res.json({ prueba, historia });
    } catch (err) {
      traducir(err);
    }
  });

  /** Registros de una entidad para probar una regla (simulación): los últimos 50. */
  router.get('/reglas/registros', guard, async (req, res) => {
    const { entidad } = parse(z.object({ entidad: z.string().max(40) }), req.query);
    res.json(
      await tx(req, async (trx): Promise<{ id: string; etiqueta: string }[]> => {
        switch (entidad) {
          case 'proyecto':
            return trx
              .selectFrom('proyectos')
              .select(['id', 'nombre as etiqueta'])
              .orderBy('creado_el', 'desc')
              .limit(50)
              .execute();
          case 'hito':
            return trx
              .selectFrom('hitos')
              .select(['id', 'nombre as etiqueta'])
              .orderBy('nombre')
              .limit(50)
              .execute();
          case 'comprobante':
            return (
              await trx
                .selectFrom('comprobantes')
                .select(['id', 'tipo', 'letra', 'numero', 'total'])
                .orderBy('creado_el', 'desc')
                .limit(50)
                .execute()
            ).map((c) => ({
              id: c.id,
              etiqueta: `${c.tipo} ${c.letra} ${c.numero === null ? 'borrador' : String(c.numero)} · $ ${String(c.total)}`,
            }));
          case 'gasto':
            return (
              await trx
                .selectFrom('gastos')
                .select(['id', 'proveedor', 'total'])
                .orderBy('fecha', 'desc')
                .limit(50)
                .execute()
            ).map((g) => ({ id: g.id, etiqueta: `${g.proveedor} · $ ${String(g.total)}` }));
          case 'movimiento':
            return (
              await trx
                .selectFrom('movimientos')
                .select(['id', 'descripcion', 'importe'])
                .orderBy('fecha', 'desc')
                .limit(50)
                .execute()
            ).map((m) => ({ id: m.id, etiqueta: `${m.descripcion} · $ ${String(m.importe)}` }));
          case 'persona':
            return trx
              .selectFrom('usuarios')
              .select(['id', 'nombre as etiqueta'])
              .orderBy('nombre')
              .limit(50)
              .execute();
          default:
            return [];
        }
      }),
    );
  });

  router.get('/reglas/:id', guard, async (req, res) => {
    res.json(await tx(req, (trx) => motor.verRegla(trx, id(req))));
  });

  router.put('/reglas/:id', guard, async (req, res) => {
    const input = parse(ruleInputSchema, req.body);
    res.json(
      await tx(req, (trx, orgId, usuarioId) =>
        motor.editarRegla(trx, {
          orgId,
          id: id(req),
          nombre: input.nombre,
          definicion: input.definicion as DefinicionRegla,
          usuarioId,
          enCurso: input.enCurso ?? 'seguir',
        }),
      ),
    );
  });

  router.post('/reglas/:id/estado', guard, async (req, res) => {
    const { estado } = parse(ruleStatusSchema, req.body);
    res.json(
      await tx(req, (trx, orgId, usuarioId) =>
        motor.cambiarEstado(trx, { orgId, id: id(req), estado, usuarioId }),
      ),
    );
  });

  router.delete('/reglas/:id', guard, async (req, res) => {
    await tx(req, (trx) => motor.borrarRegla(trx, id(req)));
    res.status(204).end();
  });

  router.post('/reglas/:id/ejecutar', guard, async (req, res) => {
    const { registroIds } = parse(ruleManualRunSchema, req.body);
    const n = await tx(req, (trx, orgId) =>
      motor.ejecutarManual(trx, { orgId, reglaId: id(req), registroIds }),
    );
    res.status(202).json({ encolados: n });
  });

  router.get('/ejecuciones', guard, async (req, res) => {
    const q = parse(executionsQuery, req.query);
    res.json(
      await tx(req, (trx) =>
        motor.listarEjecuciones(trx, {
          ...(q.regla ? { reglaId: q.regla } : {}),
          ...(q.estado ? { estado: q.estado } : {}),
        }),
      ),
    );
  });

  router.get('/ejecuciones/:id', guard, async (req, res) => {
    res.json(await tx(req, (trx) => motor.verEjecucion(trx, id(req))));
  });

  router.post('/ejecuciones/:id/reintentar', guard, async (req, res) => {
    await tx(req, (trx) => motor.reintentar(trx, id(req)));
    res.status(204).end();
  });

  // ─── Avisos: los de la persona en uso (con «ver como», los de la persona que se está viendo) ───

  const propio = permiso(null);

  router.get('/avisos', propio, async (req, res) => {
    const avisos = await tx(req, (trx, _t, usuarioId) =>
      trx
        .selectFrom('avisos')
        .select(['id', 'titulo', 'detalle', 'enlace', 'leido_el', 'creado_el'])
        .where('usuario_id', '=', usuarioId)
        .orderBy('creado_el', 'desc')
        .limit(30)
        .execute(),
    );
    res.json(
      avisos.map((a): Aviso => ({
        id: a.id,
        titulo: a.titulo,
        detalle: a.detalle,
        enlace: a.enlace,
        leido: a.leido_el !== null,
        creadoEl: new Date(a.creado_el).toISOString(),
      })),
    );
  });

  router.post('/avisos/leidos', propio, async (req, res) => {
    const ids = parse(z.object({ ids: z.array(z.uuid()).max(100).optional() }), req.body).ids;
    // Sin `ids` se marcan todos; una lista vacía no marca ninguno.
    if (ids?.length === 0) {
      res.status(204).end();
      return;
    }
    await tx(req, (trx, _t, usuarioId) => {
      let q = trx
        .updateTable('avisos')
        .set({ leido_el: new Date() })
        .where('usuario_id', '=', usuarioId)
        .where('leido_el', 'is', null);
      if (ids) q = q.where('id', 'in', ids);
      return q.execute();
    });
    res.status(204).end();
  });

  return router;
}
