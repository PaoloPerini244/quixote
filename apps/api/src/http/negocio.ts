import {
  clienteSchema,
  cronometroSchema,
  empresaSchema,
  hitoSchema,
  horaSchema,
  importarClientesSchema,
  inicioSemana,
  presupuestoSchema,
  proyectoSchema,
  revisionSchema,
  servicioSchema,
  tareaSchema,
  ESTADOS_PROYECTO,
  type Acceso,
  type Modulo,
} from '@quixote/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { NegocioService } from '../negocio/servicio.js';
import { actorDe, parse } from './acceso.js';

export interface NegocioDeps {
  service: NegocioService;
  permiso: (modulo: Modulo, acceso?: Acceso) => RequestHandler;
}

const id = (v: unknown) => parse(z.uuid(), v);

/** P0 (puesta en marcha), clientes y presupuestos, proyectos (P1) y horas (P2). */
export function createNegocioRouter({ service, permiso }: NegocioDeps): Router {
  const router = Router();

  // --- P0 · Puesta en marcha (módulo configuración) ---
  router.get('/puesta-en-marcha', permiso('configuracion'), async (req, res) => {
    res.json(await service.puestaEnMarcha(actorDe(req)));
  });
  router.put('/empresa', permiso('configuracion', 'editar'), async (req, res) => {
    await service.guardarEmpresa(actorDe(req), parse(empresaSchema, req.body));
    res.status(204).end();
  });
  // Los servicios los leen también quienes arman presupuestos y proyectos.
  router.get('/servicios', permiso('clientes'), async (req, res) => {
    res.json(await service.servicios(actorDe(req)));
  });
  router.post('/servicios', permiso('configuracion', 'editar'), async (req, res) => {
    res
      .status(201)
      .json(await service.guardarServicio(actorDe(req), parse(servicioSchema, req.body)));
  });
  router.put('/servicios/:id', permiso('configuracion', 'editar'), async (req, res) => {
    res.json(
      await service.guardarServicio(
        actorDe(req),
        parse(servicioSchema, req.body),
        id(req.params.id),
      ),
    );
  });

  // --- Clientes y presupuestos (módulo clientes) ---
  router.get('/clientes', permiso('clientes'), async (req, res) => {
    res.json(await service.clientes(actorDe(req)));
  });
  router.post('/clientes', permiso('clientes', 'editar'), async (req, res) => {
    res
      .status(201)
      .json(await service.guardarCliente(actorDe(req), parse(clienteSchema, req.body)));
  });
  router.post('/clientes/importar', permiso('clientes', 'editar'), async (req, res) => {
    const { clientes } = parse(importarClientesSchema, req.body);
    res.status(201).json(await service.importarClientes(actorDe(req), clientes));
  });
  router.put('/clientes/:id', permiso('clientes', 'editar'), async (req, res) => {
    res.json(
      await service.guardarCliente(actorDe(req), parse(clienteSchema, req.body), id(req.params.id)),
    );
  });

  router.get('/presupuestos', permiso('clientes'), async (req, res) => {
    res.json(await service.presupuestos(actorDe(req)));
  });
  router.post('/presupuestos', permiso('clientes', 'editar'), async (req, res) => {
    res
      .status(201)
      .json(await service.crearPresupuesto(actorDe(req), parse(presupuestoSchema, req.body)));
  });
  router.put('/presupuestos/:id/estado', permiso('clientes', 'editar'), async (req, res) => {
    const { estado } = parse(
      z.object({ estado: z.enum(['borrador', 'enviado', 'rechazado']) }),
      req.body,
    );
    await service.cambiarEstadoPresupuesto(actorDe(req), id(req.params.id), estado);
    res.status(204).end();
  });
  router.post('/presupuestos/:id/aceptar', permiso('clientes', 'editar'), async (req, res) => {
    res.status(201).json(await service.aceptarPresupuesto(actorDe(req), id(req.params.id)));
  });

  // --- P1 · Proyectos ---
  router.get('/proyectos', permiso('proyectos'), async (req, res) => {
    res.json(await service.proyectos(actorDe(req)));
  });
  router.post('/proyectos', permiso('proyectos', 'editar'), async (req, res) => {
    res
      .status(201)
      .json(await service.guardarProyecto(actorDe(req), parse(proyectoSchema, req.body)));
  });
  router.get('/proyectos/:id', permiso('proyectos'), async (req, res) => {
    res.json(await service.proyecto(actorDe(req), id(req.params.id)));
  });
  router.put('/proyectos/:id', permiso('proyectos', 'editar'), async (req, res) => {
    res.json(
      await service.guardarProyecto(
        actorDe(req),
        parse(proyectoSchema, req.body),
        id(req.params.id),
      ),
    );
  });
  router.put('/proyectos/:id/estado', permiso('proyectos', 'editar'), async (req, res) => {
    const { estado } = parse(z.object({ estado: z.enum(ESTADOS_PROYECTO) }), req.body);
    await service.cambiarEstadoProyecto(actorDe(req), id(req.params.id), estado);
    res.status(204).end();
  });
  router.post('/proyectos/:id/tareas', permiso('proyectos', 'editar'), async (req, res) => {
    await service.agregarTarea(actorDe(req), id(req.params.id), parse(tareaSchema, req.body));
    res.status(201).json({ ok: true });
  });
  router.put('/proyectos/:id/tareas/:tareaId', permiso('proyectos', 'editar'), async (req, res) => {
    const { hecha } = parse(z.object({ hecha: z.boolean() }), req.body);
    await service.marcarTarea(actorDe(req), id(req.params.id), id(req.params.tareaId), hecha);
    res.status(204).end();
  });
  router.post('/proyectos/:id/hitos', permiso('proyectos', 'editar'), async (req, res) => {
    await service.agregarHito(actorDe(req), id(req.params.id), parse(hitoSchema, req.body));
    res.status(201).json({ ok: true });
  });

  router.put('/proyectos/:id/hitos/:hitoId', permiso('proyectos', 'editar'), async (req, res) => {
    const { estado } = parse(z.object({ estado: z.enum(['pendiente', 'cumplido']) }), req.body);
    await service.marcarHito(actorDe(req), id(req.params.id), id(req.params.hitoId), estado);
    res.status(204).end();
  });

  // --- P2 · Horas ---
  router.get('/horas', permiso('horas'), async (req, res) => {
    const q = parse(
      z.object({ desde: z.iso.date(), alcance: z.enum(['mias', 'equipo']).default('mias') }),
      req.query,
    );
    res.json(await service.horas(actorDe(req), inicioSemana(q.desde), q.alcance));
  });
  router.get('/horas/proyectos', permiso('horas', 'editar'), async (req, res) => {
    res.json(await service.paraCargar(actorDe(req)));
  });
  router.post('/horas', permiso('horas', 'editar'), async (req, res) => {
    res.status(201).json(await service.guardarHora(actorDe(req), parse(horaSchema, req.body)));
  });
  router.put('/horas/:id', permiso('horas', 'editar'), async (req, res) => {
    res.json(
      await service.guardarHora(actorDe(req), parse(horaSchema, req.body), id(req.params.id)),
    );
  });
  router.delete('/horas/:id', permiso('horas', 'editar'), async (req, res) => {
    await service.borrarHora(actorDe(req), id(req.params.id));
    res.status(204).end();
  });
  router.post('/horas/enviar', permiso('horas', 'editar'), async (req, res) => {
    const { desde } = parse(z.object({ desde: z.iso.date() }), req.body);
    res.json(await service.enviarSemana(actorDe(req), desde));
  });
  router.post('/horas/revisar', permiso('horas', 'editar'), async (req, res) => {
    const { ids, aprobar, motivo } = parse(revisionSchema, req.body);
    res.json(await service.revisarHoras(actorDe(req), ids, aprobar, motivo));
  });

  router.get('/cronometro', permiso('horas', 'editar'), async (req, res) => {
    res.json(await service.cronometro(actorDe(req)));
  });
  router.post('/cronometro', permiso('horas', 'editar'), async (req, res) => {
    await service.iniciarCronometro(actorDe(req), parse(cronometroSchema, req.body));
    res.status(201).json({ ok: true });
  });
  router.post('/cronometro/parar', permiso('horas', 'editar'), async (req, res) => {
    const { descripcion } = parse(
      z.object({ descripcion: z.string().trim().max(500).optional() }),
      req.body ?? {},
    );
    res.status(201).json(await service.pararCronometro(actorDe(req), descripcion));
  });
  router.delete('/cronometro', permiso('horas', 'editar'), async (req, res) => {
    await service.descartarCronometro(actorDe(req));
    res.status(204).end();
  });

  return router;
}
