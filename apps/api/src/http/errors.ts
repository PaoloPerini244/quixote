import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';

/** Error esperado de negocio: se responde con su estado y código tal cual. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound: RequestHandler = (req) => {
  throw new AppError(404, 'not_found', `No existe ${req.method} ${req.path}`);
};

/** Errores que causó el pedido (JSON mal armado, cuerpo enorme, URL o id inválidos), no la API. */
function errorDelPedido(err: unknown): AppError | null {
  const e = err as { status?: unknown; code?: unknown } | null;
  if (e?.status === 413) {
    return new AppError(413, 'muy_grande', 'Lo que mandaste es demasiado grande.');
  }
  // body-parser y el router de Express marcan sus errores con un estado 4xx.
  const estado = typeof e?.status === 'number' ? e.status : 0;
  if ((estado >= 400 && estado < 500) || err instanceof URIError || e?.code === '22P02') {
    return new AppError(estado || 400, 'datos_invalidos', 'Revisá los datos enviados.');
  }
  return null;
}

/** AppError → su estado; cualquier otro → 500 (se loguea, no se expone). */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (original: unknown, _req, res, next) => {
    // Con la respuesta empezada ya no se puede cambiar el estado: Express corta la conexión.
    if (res.headersSent) {
      next(original);
      return;
    }
    const err = original instanceof AppError ? original : (errorDelPedido(original) ?? original);
    if (err instanceof AppError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    // FK compuesta rota: el id que se mandó no existe en esta cuenta (o es de otra).
    if ((err as { code?: string } | null)?.code === '23503') {
      res.status(400).json({
        error: {
          code: 'referencia_invalida',
          message: 'Algún dato elegido no existe en tu cuenta.',
        },
      });
      return;
    }
    logger.error({ err }, 'Error no esperado');
    res.status(500).json({ error: { code: 'internal', message: 'Error interno' } });
  };
}
