import { HEALTH_PATH } from '@quixote/shared';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { CobranzasService } from '../cobranzas/servicio.js';
import type { FinanzasService } from '../finanzas/servicio.js';
import type { FacturacionService } from '../facturacion/servicio.js';
import type { GastosService } from '../gastos/servicio.js';
import type { NegocioService } from '../negocio/servicio.js';
import { createAccesoRouter, crearPermiso, type AccesoDeps } from './acceso.js';
import { AppError, errorHandler, notFound } from './errors.js';
import { checkHealth, type HealthDeps } from './health.js';
import { createCobranzasRouter } from './cobranzas.js';
import { createFinanzasRouter } from './finanzas.js';
import { createFacturacionRouter } from './facturacion.js';
import { createNegocioRouter } from './negocio.js';
import { createReglasRouter } from './reglas.js';
import type { QuixoteMotor } from '../motor/index.js';
import type { Db } from '../db/index.js';

export interface AppDeps {
  logger: Logger;
  health: HealthDeps;
  /** Demo con permiso; los tests de salud la omiten. */
  acceso?: AccesoDeps;
  /** Módulos del ERP; necesitan la sesión del router de acceso. */
  negocio?: NegocioService;
  facturacion?: FacturacionService;
  cobranzas?: { cobranzas: CobranzasService; gastos: GastosService };
  finanzas?: FinanzasService;
  /** Motor de reglas y avisos (hito 7). */
  reglas?: { db: Db; motor: QuixoteMotor };
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  // Detrás del Worker de Cloudflare y del proxy de Render: se confía solo en el primer salto.
  app.set('trust proxy', 1);
  app.use(helmet());
  // Importar clientes manda hasta 500 de una vez: no entra en el límite general.
  app.use('/api/clientes/importar', express.json({ limit: '1mb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use(pinoHttp({ logger: deps.logger }));

  // Escrituras solo desde la web propia (además de SameSite=Lax): frena CSRF desde otro sitio.
  if (deps.acceso) {
    const webOrigin = new URL(deps.acceso.webUrl).origin;
    app.use((req, _res, next) => {
      const origin = req.headers.origin;
      if (req.method !== 'GET' && req.method !== 'HEAD' && origin && origin !== webOrigin) {
        throw new AppError(403, 'origen_invalido', 'Origen no permitido.');
      }
      next();
    });
  }

  app.get(HEALTH_PATH, async (_req, res) => {
    const health = await checkHealth(deps.health);
    res.status(health.estado === 'ok' ? 200 : 503).json(health);
  });

  if (deps.acceso) {
    // El router de acceso carga la sesión de cada pedido a /api; después siguen los módulos.
    app.use('/api', createAccesoRouter(deps.acceso));
    if (deps.negocio) {
      const permiso = crearPermiso(deps.acceso.service);
      app.use('/api', createNegocioRouter({ service: deps.negocio, permiso }));
    }
    if (deps.facturacion) {
      const permiso = crearPermiso(deps.acceso.service);
      app.use('/api', createFacturacionRouter({ service: deps.facturacion, permiso }));
    }
    if (deps.cobranzas) {
      const permiso = crearPermiso(deps.acceso.service);
      app.use('/api', createCobranzasRouter({ ...deps.cobranzas, permiso }));
    }
    if (deps.finanzas) {
      const permiso = crearPermiso(deps.acceso.service);
      app.use('/api', createFinanzasRouter({ service: deps.finanzas, permiso }));
    }
    if (deps.reglas) {
      const permiso = crearPermiso(deps.acceso.service);
      app.use('/api', createReglasRouter({ ...deps.reglas, permiso }));
    }
  }

  app.use(notFound);
  app.use(errorHandler(deps.logger));
  return app;
}
