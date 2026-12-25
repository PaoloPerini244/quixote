import type {
  ComprobanteDetalle,
  ComprobanteInput,
  ComprobanteResumen,
  Facturable,
  FacturarProyectoInput,
  NotaInput,
  Talonario,
  TalonarioInput,
} from '@quixote/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './http.ts';
import { useAccion } from './negocio.ts';

// Lo que cambia al facturar: comprobantes, lo pendiente de facturar, proyectos (hitos) y horas.
const AL_FACTURAR = [
  'comprobantes',
  'comprobante',
  'facturable',
  'proyectos',
  'talonarios',
  'cobranzas',
  'cuenta-corriente',
  'gastos',
  'flujo',
];

export const useTalonarios = (enabled = true) =>
  useQuery({
    queryKey: ['talonarios'],
    queryFn: () => api<Talonario[]>('/api/talonarios'),
    enabled,
  });
export const useGuardarTalonario = () =>
  useAccion(
    ({ id, ...body }: TalonarioInput & { id?: string | undefined }) => ({
      path: id ? `/api/talonarios/${id}` : '/api/talonarios',
      method: id ? 'PUT' : 'POST',
      body,
    }),
    ['talonarios', 'puesta'],
  );

export const useFacturable = (enabled = true) =>
  useQuery({
    queryKey: ['facturable'],
    queryFn: () => api<Facturable[]>('/api/facturable'),
    enabled,
  });

export const useComprobantes = () =>
  useQuery({
    queryKey: ['comprobantes'],
    queryFn: () => api<ComprobanteResumen[]>('/api/comprobantes'),
  });
export const useComprobante = (id: string) =>
  useQuery({
    queryKey: ['comprobante', id],
    queryFn: () => api<ComprobanteDetalle>(`/api/comprobantes/${id}`),
  });

export const useGuardarComprobante = () =>
  useAccion<ComprobanteInput & { id?: string | undefined }, { id: string } | undefined>(
    ({ id, ...body }) => ({
      path: id ? `/api/comprobantes/${id}` : '/api/comprobantes',
      method: id ? 'PUT' : 'POST',
      body,
    }),
    AL_FACTURAR,
  );
export const useFacturarProyecto = () =>
  useAccion<FacturarProyectoInput, { id: string }>(
    (body) => ({ path: '/api/comprobantes/desde-proyecto', method: 'POST', body }),
    AL_FACTURAR,
  );
export const useBorrarComprobante = () =>
  useAccion((id: string) => ({ path: `/api/comprobantes/${id}`, method: 'DELETE' }), AL_FACTURAR);
export const useEmitir = () =>
  useAccion<string, ComprobanteDetalle>(
    (id) => ({ path: `/api/comprobantes/${id}/emitir`, method: 'POST' }),
    AL_FACTURAR,
  );
export const useCrearNota = (facturaId: string) =>
  useAccion<NotaInput, { id: string }>(
    (body) => ({ path: `/api/comprobantes/${facturaId}/notas`, method: 'POST', body }),
    AL_FACTURAR,
  );
export const useEnviar = () =>
  useAccion<string, { enviadoA: string }>(
    (id) => ({ path: `/api/comprobantes/${id}/enviar`, method: 'POST' }),
    ['comprobantes', 'comprobante'],
  );
