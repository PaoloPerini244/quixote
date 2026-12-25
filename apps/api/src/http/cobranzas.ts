import {
  ARCHIVO_MAX_BYTES,
  cobroSchema,
  gastoSchema,
  revisionGastoSchema,
  type Acceso,
  type Modulo,
} from '@quixote/shared';
import express, { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { CobranzasService } from '../cobranzas/servicio.js';
import type { GastosService } from '../gastos/servicio.js';
import { actorDe, nombreArchivo, parse } from './acceso.js';

export interface CobranzasDeps {
  cobranzas: CobranzasService;
  gastos: GastosService;
  permiso: (modulo: Modulo, acceso?: Acceso) => RequestHandler;
}

const id = (v: unknown) => parse(z.uuid(), v);

/** P4 · Cobranzas y P5 · Gastos y reintegros (con sus comprobantes adjuntos). */
export function createCobranzasRouter({ cobranzas, gastos, permiso }: CobranzasDeps): Router {
  const router = Router();

  router.get('/cobranzas', permiso('cobranzas'), async (req, res) => {
    res.json(await cobranzas.resumen(actorDe(req)));
  });
  router.get('/cobranzas/clientes/:id', permiso('cobranzas'), async (req, res) => {
    res.json(await cobranzas.cuentaCorriente(actorDe(req), id(req.params.id)));
  });
  router.post(
    '/cobranzas/comprobantes/:id/recordatorio',
    permiso('cobranzas', 'editar'),
    async (req, res) => {
      res.json(await cobranzas.recordatorio(actorDe(req), id(req.params.id)));
    },
  );
  router.get('/cobros', permiso('cobranzas'), async (req, res) => {
    const { clienteId } = parse(z.object({ clienteId: z.uuid().optional() }), req.query);
    res.json(await cobranzas.cobros(actorDe(req), clienteId));
  });
  router.post('/cobros', permiso('cobranzas', 'editar'), async (req, res) => {
    res
      .status(201)
      .json(await cobranzas.registrarCobro(actorDe(req), parse(cobroSchema, req.body)));
  });
  router.post('/cobros/:id/anular', permiso('cobranzas', 'editar'), async (req, res) => {
    await cobranzas.anularCobro(actorDe(req), id(req.params.id));
    res.status(204).end();
  });

  router.get('/gastos', permiso('gastos'), async (req, res) => {
    res.json(await gastos.gastos(actorDe(req)));
  });
  router.post('/gastos', permiso('gastos', 'editar'), async (req, res) => {
    res.status(201).json(await gastos.crear(actorDe(req), parse(gastoSchema, req.body)));
  });
  router.put('/gastos/:id', permiso('gastos', 'editar'), async (req, res) => {
    res.json(await gastos.editar(actorDe(req), id(req.params.id), parse(gastoSchema, req.body)));
  });
  router.delete('/gastos/:id', permiso('gastos', 'editar'), async (req, res) => {
    await gastos.borrar(actorDe(req), id(req.params.id));
    res.status(204).end();
  });
  router.post('/gastos/:id/revision', permiso('gastos', 'editar'), async (req, res) => {
    res.json(
      await gastos.revisar(actorDe(req), id(req.params.id), parse(revisionGastoSchema, req.body)),
    );
  });
  router.post('/gastos/:id/reintegro', permiso('gastos', 'editar'), async (req, res) => {
    res.json(await gastos.reintegrar(actorDe(req), id(req.params.id)));
  });

  // El archivo viaja crudo en el cuerpo y el nombre en un encabezado (sin multipart).
  router.post(
    '/archivos',
    permiso('gastos', 'editar'),
    express.raw({ type: () => true, limit: ARCHIVO_MAX_BYTES }),
    async (req, res) => {
      const nombre = nombreArchivo(req, 'comprobante');
      const contenido = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      res.status(201).json(await gastos.subirArchivo(actorDe(req), { nombre, contenido }));
    },
  );
  router.get('/archivos/:id', permiso('gastos'), async (req, res) => {
    const ar = await gastos.archivo(actorDe(req), id(req.params.id));
    res.set('Cache-Control', 'private, no-store');
    if (ar.url) {
      res.redirect(302, ar.url);
      return;
    }
    res
      .type(ar.tipo)
      .set('Content-Disposition', `inline; filename="${encodeURIComponent(ar.nombre)}"`)
      .set('X-Content-Type-Options', 'nosniff')
      .send(ar.contenido);
  });

  return router;
}
