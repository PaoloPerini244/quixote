import type {
  Candidato,
  ConciliacionCuenta,
  ConciliarInput,
  ConceptoMovimiento,
  CuentaFondos,
  CuentaFondosInput,
  FlujoFondos,
  MovimientoManualInput,
} from '@quixote/shared';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from './http.ts';
import { useAccion } from './negocio.ts';

// Conciliar mueve saldos, pendientes y el flujo; crear un gasto o tocar un cobro cambia esas listas.
const AL_CONCILIAR = ['cuentas-fondos', 'conciliacion', 'candidatos', 'flujo', 'gastos', 'cobros'];

export const useCuentasFondos = () =>
  useQuery({
    queryKey: ['cuentas-fondos'],
    queryFn: () => api<CuentaFondos[]>('/api/finanzas/cuentas'),
  });

export const useConciliacion = (cuentaId: string | null) =>
  useQuery({
    queryKey: ['conciliacion', cuentaId],
    queryFn: () => api<ConciliacionCuenta>(`/api/finanzas/cuentas/${cuentaId ?? ''}/conciliacion`),
    enabled: cuentaId !== null,
  });

export const useCandidatos = (movimientoId: string | null) =>
  useQuery({
    queryKey: ['candidatos', movimientoId],
    queryFn: () => api<Candidato[]>(`/api/finanzas/movimientos/${movimientoId ?? ''}/candidatos`),
    enabled: movimientoId !== null,
  });

export const useFlujo = () =>
  useQuery({ queryKey: ['flujo'], queryFn: () => api<FlujoFondos>('/api/finanzas/flujo') });

export const useGuardarCuenta = () =>
  useAccion(
    ({ id, ...body }: CuentaFondosInput & { id?: string | undefined }) => ({
      path: id ? `/api/finanzas/cuentas/${id}` : '/api/finanzas/cuentas',
      method: id ? 'PUT' : 'POST',
      body,
    }),
    AL_CONCILIAR,
  );

export const useMovimientoManual = () =>
  useAccion(
    ({ cuentaId, ...body }: MovimientoManualInput & { cuentaId: string }) => ({
      path: `/api/finanzas/cuentas/${cuentaId}/movimientos`,
      method: 'POST',
      body,
    }),
    AL_CONCILIAR,
  );

export const useBorrarMovimiento = () =>
  useAccion(
    (id: string) => ({ path: `/api/finanzas/movimientos/${id}`, method: 'DELETE' }),
    AL_CONCILIAR,
  );

export const useConciliar = () =>
  useAccion<ConciliarInput, { conciliados: number }>(
    (body) => ({ path: '/api/finanzas/conciliar', method: 'POST', body }),
    AL_CONCILIAR,
  );

export const useExplicar = () =>
  useAccion(
    ({ id, ...body }: { id: string; concepto: ConceptoMovimiento; nota?: string | undefined }) => ({
      path: `/api/finanzas/movimientos/${id}/explicar`,
      method: 'POST',
      body,
    }),
    AL_CONCILIAR,
  );

export const useGastoDesdeMovimiento = () =>
  useAccion(
    ({
      id,
      ...body
    }: {
      id: string;
      proveedor: string;
      descripcion: string;
      categoria: string;
    }) => ({
      path: `/api/finanzas/movimientos/${id}/gasto`,
      method: 'POST',
      body,
    }),
    AL_CONCILIAR,
  );

export const useDesconciliar = () =>
  useAccion(
    (id: string) => ({ path: `/api/finanzas/movimientos/${id}/desconciliar`, method: 'POST' }),
    AL_CONCILIAR,
  );

export interface ResultadoExtracto {
  extractoId: string;
  nuevos: number;
  repetidos: number;
  errores: string[];
}

/** El extracto viaja crudo, como los comprobantes de gastos. */
export async function subirExtracto(cuentaId: string, archivo: File): Promise<ResultadoExtracto> {
  const res = await fetch(`/api/finanzas/cuentas/${cuentaId}/extractos`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': archivo.type || 'text/plain',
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
      error?.message ?? 'No se pudo subir el extracto.',
    );
  }
  return data as ResultadoExtracto;
}
