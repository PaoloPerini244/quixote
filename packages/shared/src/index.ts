import { z } from 'zod';

/** Salud de la API: la consultan el front, Render y el E2E de humo. */
export const HEALTH_PATH = '/api/salud';

/** Estado de cada dependencia: `sin_configurar` cuando falta su variable de entorno. */
export const dependencyStatusSchema = z.enum(['ok', 'caido', 'sin_configurar']);
export type DependencyStatus = z.infer<typeof dependencyStatusSchema>;

export const healthResponseSchema = z.object({
  estado: z.enum(['ok', 'degradado']),
  base: dependencyStatusSchema,
  ia: dependencyStatusSchema,
  version: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

/** La API está sana si responde la base; la IA caída solo la degrada (todo lo demás sigue). */
export function overallStatus(base: DependencyStatus): HealthResponse['estado'] {
  return base === 'ok' ? 'ok' : 'degradado';
}
export * from './acceso.js';
export * from './negocio.js';
export * from './facturacion.js';
export * from './cobranzas.js';
export * from './finanzas.js';
export * from './reglas.js';
