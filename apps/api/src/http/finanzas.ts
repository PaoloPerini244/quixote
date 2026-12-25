import {
  ARCHIVO_MAX_BYTES,
  conciliarSchema,
  cuentaFondosSchema,
  explicarSchema,
  gastoDesdeMovimientoSchema,
  movimientoManualSchema,
  type Acceso,
  type Modulo,
} from '@quixote/shared';
import express, { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { FinanzasService } from '../finanzas/servicio.js';
import { actorDe, nombreArchivo, parse } from './acceso.js';

export interface FinanzasDeps {
  service: FinanzasService;
  permiso: (modulo: Modulo, acceso?: Acceso) => RequestHandler;
}

const id = (v: unknown) => parse(z.uuid(), v);

/** P6 · Finanzas: bancos y cajas, extractos, conciliación y flujo de fondos. */
export function createFinanzasRouter({ service, permiso }: FinanzasDeps): Router {
  const router = Router();
  const ver = permiso('finanzas');
  const editar = permiso('finanzas', 'editar');

  router.get('/finanzas/cuentas', ver, async (req, res) => {
    res.json(await service.cuentas(actorDe(req)));
  });
  router.post('/finanzas/cuentas', editar, async (req, res) => {
    res
      .status(201)
      .json(await service.crearCuenta(actorDe(req), parse(cuentaFondosSchema, req.body)));
  });
  router.put('/finanzas/cuentas/:id', editar, async (req, res) => {
    res.json(
      await service.editarCuenta(
        actorDe(req),
        id(req.params.id),
        parse(cuentaFondosSchema, req.body),
      ),
    );
  });
  router.get('/finanzas/cuentas/:id/conciliacion', ver, async (req, res) => {
    res.json(await service.conciliacion(actorDe(req), id(req.params.id)));
  });
  router.post('/finanzas/cuentas/:id/movimientos', editar, async (req, res) => {
    res
      .status(201)
      .json(
        await service.movimientoManual(
          actorDe(req),
          id(req.params.id),
          parse(movimientoManualSchema, req.body),
        ),
      );
  });
  // Como los comprobantes de gastos: el archivo crudo en el cuerpo y el nombre en un encabezado.
  router.post(
    '/finanzas/cuentas/:id/extractos',
    editar,
    express.raw({ type: () => true, limit: ARCHIVO_MAX_BYTES }),
    async (req, res) => {
      const nombre = nombreArchivo(req, 'extracto');
      const contenido = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      res
        .status(201)
        .json(await service.subirExtracto(actorDe(req), id(req.params.id), { nombre, contenido }));
    },
  );

  router.delete('/finanzas/movimientos/:id', editar, async (req, res) => {
    await service.borrarMovimiento(actorDe(req), id(req.params.id));
    res.status(204).end();
  });
  router.get('/finanzas/movimientos/:id/candidatos', ver, async (req, res) => {
    res.json(await service.candidatosDe(actorDe(req), id(req.params.id)));
  });
  router.post('/finanzas/conciliar', editar, async (req, res) => {
    res.json(await service.conciliar(actorDe(req), parse(conciliarSchema, req.body)));
  });
  router.post('/finanzas/movimientos/:id/explicar', editar, async (req, res) => {
    await service.explicar(actorDe(req), id(req.params.id), parse(explicarSchema, req.body));
    res.status(204).end();
  });
  router.post('/finanzas/movimientos/:id/gasto', editar, async (req, res) => {
    res
      .status(201)
      .json(
        await service.crearGasto(
          actorDe(req),
          id(req.params.id),
          parse(gastoDesdeMovimientoSchema, req.body),
        ),
      );
  });
  router.post('/finanzas/movimientos/:id/desconciliar', editar, async (req, res) => {
    await service.desconciliar(actorDe(req), id(req.params.id));
    res.status(204).end();
  });

  router.get('/finanzas/flujo', ver, async (req, res) => {
    res.json(await service.flujo(actorDe(req)));
  });

  return router;
}
