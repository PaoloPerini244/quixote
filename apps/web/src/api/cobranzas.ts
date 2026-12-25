import type {
  Cobro,
  CobroInput,
  CuentaCorriente,
  Gasto,
  GastoInput,
  ResumenCobranzas,
} from '@quixote/shared';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from './http.ts';
import { useAccion } from './negocio.ts';

// Un cobro cambia el resumen, la cuenta corriente y la lista de recibos.
const AL_COBRAR = [
  'cobranzas',
  'cuenta-corriente',
  'cobros',
  'flujo',
  'conciliacion',
  'candidatos',
];

export const useResumenCobranzas = () =>
  useQuery({
    queryKey: ['cobranzas'],
    queryFn: () => api<ResumenCobranzas>('/api/cobranzas'),
  });

export const useCuentaCorriente = (clienteId: string | null) =>
  useQuery({
    queryKey: ['cuenta-corriente', clienteId],
    queryFn: () => api<CuentaCorriente>(`/api/cobranzas/clientes/${clienteId ?? ''}`),
    enabled: clienteId !== null,
  });

export const useCobros = () =>
  useQuery({ queryKey: ['cobros'], queryFn: () => api<Cobro[]>('/api/cobros') });

export const useRegistrarCobro = () =>
  useAccion<CobroInput, { id: string }>(
    (body) => ({ path: '/api/cobros', method: 'POST', body }),
    AL_COBRAR,
  );

export const useAnularCobro = () =>
  useAccion((id: string) => ({ path: `/api/cobros/${id}/anular`, method: 'POST' }), AL_COBRAR);

export const useRecordatorio = () =>
  useAccion<string, { etapa: string; enviadoA: string }>(
    (id) => ({ path: `/api/cobranzas/comprobantes/${id}/recordatorio`, method: 'POST' }),
    AL_COBRAR,
  );

// Un gasto aprobado y re-facturable aparece en «Para facturar».
const AL_GASTAR = ['gastos', 'facturable', 'flujo', 'conciliacion', 'candidatos'];

export const useGastos = () =>
  useQuery({ queryKey: ['gastos'], queryFn: () => api<Gasto[]>('/api/gastos') });

export const useGuardarGasto = () =>
  useAccion(
    ({ id, ...body }: GastoInput & { id?: string | undefined }) => ({
      path: id ? `/api/gastos/${id}` : '/api/gastos',
      method: id ? 'PUT' : 'POST',
      body,
    }),
    AL_GASTAR,
  );

export const useBorrarGasto = () =>
  useAccion((id: string) => ({ path: `/api/gastos/${id}`, method: 'DELETE' }), AL_GASTAR);

export const useRevisarGasto = () =>
  useAccion(
    ({ id, ...body }: { id: string; aprobar: boolean; motivo?: string }) => ({
      path: `/api/gastos/${id}/revision`,
      method: 'POST',
      body,
    }),
    AL_GASTAR,
  );

export const useReintegrar = () =>
  useAccion((id: string) => ({ path: `/api/gastos/${id}/reintegro`, method: 'POST' }), AL_GASTAR);

/** Sube el comprobante crudo (sin multipart): el nombre va en un encabezado. */
export async function subirArchivo(archivo: File): Promise<{ id: string; nombre: string }> {
  const res = await fetch('/api/archivos', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': archivo.type || 'application/octet-stream',
      'X-Nombre-Archivo': encodeURIComponent(archivo.name),
    },
    body: archivo,
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(
      res.status,
      error?.code ?? 'error',
      error?.message ?? 'No se pudo subir el archivo.',
    );
  }
  return data as { id: string; nombre: string };
}
