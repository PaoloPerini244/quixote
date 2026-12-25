import {
  comprobanteSchema,
  facturarProyectoSchema,
  notaSchema,
  talonarioSchema,
  type Acceso,
  type Modulo,
} from '@quixote/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { FacturacionService } from '../facturacion/servicio.js';
import { actorDe, parse } from './acceso.js';

export interface FacturacionDeps {
  service: FacturacionService;
  permiso: (modulo: Modulo, acceso?: Acceso) => RequestHandler;
}

const id = (v: unknown) => parse(z.uuid(), v);

/** P3 · Facturación. Los talonarios se crean en la puesta en marcha (módulo configuración). */
export function createFacturacionRouter({ service, permiso }: FacturacionDeps): Router {
  const router = Router();

  router.get('/talonarios', permiso('facturacion'), async (req, res) => {
    res.json(await service.talonarios(actorDe(req)));
  });
  router.post('/talonarios', permiso('configuracion', 'editar'), async (req, res) => {
    res
      .status(201)
      .json(await service.guardarTalonario(actorDe(req), parse(talonarioSchema, req.body)));
  });
  router.put('/talonarios/:id', permiso('configuracion', 'editar'), async (req, res) => {
    res.json(
      await service.guardarTalonario(
        actorDe(req),
        parse(talonarioSchema, req.body),
        id(req.params.id),
      ),
    );
  });

  router.get('/facturable', permiso('facturacion', 'editar'), async (req, res) => {
    res.json(await service.facturable(actorDe(req)));
  });

  router.get('/comprobantes', permiso('facturacion'), async (req, res) => {
    const { clienteId } = parse(z.object({ clienteId: z.uuid().optional() }), req.query);
    res.json(await service.comprobantes(actorDe(req), clienteId));
  });
  router.post('/comprobantes', permiso('facturacion', 'editar'), async (req, res) => {
    res
      .status(201)
      .json(await service.crearBorrador(actorDe(req), parse(comprobanteSchema, req.body)));
  });
  router.post(
    '/comprobantes/desde-proyecto',
    permiso('facturacion', 'editar'),
    async (req, res) => {
      res
        .status(201)
        .json(
          await service.facturarProyecto(actorDe(req), parse(facturarProyectoSchema, req.body)),
        );
    },
  );
  router.get('/comprobantes/:id', permiso('facturacion'), async (req, res) => {
    res.json(await service.comprobante(actorDe(req), id(req.params.id)));
  });
  router.put('/comprobantes/:id', permiso('facturacion', 'editar'), async (req, res) => {
    await service.editarBorrador(
      actorDe(req),
      id(req.params.id),
      parse(comprobanteSchema, req.body),
    );
    res.status(204).end();
  });
  router.delete('/comprobantes/:id', permiso('facturacion', 'editar'), async (req, res) => {
    await service.borrarBorrador(actorDe(req), id(req.params.id));
    res.status(204).end();
  });
  router.post('/comprobantes/:id/emitir', permiso('facturacion', 'editar'), async (req, res) => {
    res.json(await service.emitir(actorDe(req), id(req.params.id)));
  });
  router.post('/comprobantes/:id/notas', permiso('facturacion', 'editar'), async (req, res) => {
    res
      .status(201)
      .json(await service.crearNota(actorDe(req), id(req.params.id), parse(notaSchema, req.body)));
  });
  router.get('/comprobantes/:id/pdf', permiso('facturacion'), async (req, res) => {
    const { nombre, contenido } = await service.pdf(actorDe(req), id(req.params.id));
    res
      .type('application/pdf')
      .set('Content-Disposition', `inline; filename="${nombre}"`)
      .set('Cache-Control', 'private, no-store')
      .send(contenido);
  });
  router.post('/comprobantes/:id/enviar', permiso('facturacion', 'editar'), async (req, res) => {
    res.json(await service.enviar(actorDe(req), id(req.params.id)));
  });

  return router;
}
