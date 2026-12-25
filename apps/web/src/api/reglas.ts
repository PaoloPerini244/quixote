import type { ExecutionStatus, RuleDefinition, RuleInput, RuleStatus } from '@quixote/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './http.ts';

// ─── Catálogo (lo arma el motor con el catálogo de Trebol) ───

export interface CatalogField {
  clave: string;
  etiqueta: string;
  tipo: 'texto' | 'numero' | 'fecha' | 'lista' | 'opcion';
  opciones?: { valor: string; etiqueta: string }[];
}
export interface CatalogParam {
  clave: string;
  etiqueta: string;
  tipo: 'texto' | 'texto_largo' | 'numero' | 'opcion';
  requerido?: boolean;
  opciones?: { valor: string; etiqueta: string }[];
  min?: number;
  max?: number;
}
export interface Catalog {
  entidades: { clave: string; etiqueta: string; campos: CatalogField[] }[];
  disparadores: {
    clave: string;
    etiqueta: string;
    tipo: 'evento' | 'inactividad' | 'manual';
    entidad: string;
  }[];
  acciones: { clave: string; etiqueta: string; entidades: string[]; params: CatalogParam[] }[];
  plantillas: { clave: string; nombre: string; descripcion: string; definicion: RuleDefinition }[];
}

export interface RuleRow {
  id: string;
  nombre: string;
  estado: RuleStatus;
  disparador: string;
  version: number;
  plantilla: string | null;
  actualizada: string;
  corridas30d: number;
  fallidas30d: number;
}

export interface RuleDetail {
  id: string;
  nombre: string;
  estado: RuleStatus;
  version: number;
  definicion: RuleDefinition | null;
  versiones: {
    version: number;
    definicion: RuleDefinition;
    autor: string | null;
    creada: string;
  }[];
}

export interface ExecutionRow {
  id: string;
  reglaId: string;
  regla: string;
  version: number;
  entidad: string;
  registroId: string;
  estado: ExecutionStatus;
  error: string | null;
  despierta: string | null;
  profundidad: number;
  creada: string;
  terminada: string | null;
}

export interface ConditionTrace {
  campo: string;
  op: string;
  valor: unknown;
  actual: unknown;
  ok: boolean;
}

export interface ExecutionDetail extends Omit<ExecutionRow, 'regla' | 'profundidad'> {
  intentos: number;
  condiciones: ConditionTrace[];
  evento: {
    tipo: string;
    cadena: { reglaId: string; profundidad: number } | null;
    creado: string;
  } | null;
  pasos: {
    indice: number;
    tipo: string;
    estado: 'hecho' | 'fallo' | 'esperando';
    resumen: string | null;
    error: string | null;
    intentos: number;
    ms: number | null;
  }[];
}

export interface Simulation {
  prueba: {
    coincide: boolean;
    condiciones: ConditionTrace[];
    salida: { ok: boolean; traza: ConditionTrace[] } | null;
    pasos: { indice: number; tipo: string; descripcion: string }[];
  } | null;
  historia: { dias: number; veces: number; registros: string[] };
}

/** Registros de una entidad para probar una regla (los últimos 50). */
export function useRuleRecords(entidad: string | undefined) {
  return useQuery({
    queryKey: ['reglas', 'registros', entidad],
    queryFn: () =>
      api<{ id: string; etiqueta: string }[]>(
        `/api/reglas/registros?entidad=${encodeURIComponent(entidad ?? '')}`,
      ),
    enabled: Boolean(entidad),
  });
}

export function useRuleCatalog() {
  return useQuery({
    queryKey: ['reglas', 'catalogo'],
    queryFn: () => api<Catalog>('/api/reglas/catalogo'),
    staleTime: Infinity,
  });
}

export function useRules() {
  return useQuery({ queryKey: ['reglas', 'lista'], queryFn: () => api<RuleRow[]>('/api/reglas') });
}

export function useRule(id: string | undefined) {
  return useQuery({
    queryKey: ['reglas', 'detalle', id],
    queryFn: () => api<RuleDetail>(`/api/reglas/${id ?? ''}`),
    enabled: !!id,
  });
}

function useInvalidateRules() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['reglas'] });
}

/** Crear devuelve el id; editar, la versión nueva y cuántas en curso se cancelaron. */
export interface SaveResult {
  id?: string;
  version?: number;
  canceladas?: number;
}

export function useSaveRule(id?: string) {
  const invalidate = useInvalidateRules();
  return useMutation({
    mutationFn: (body: RuleInput) =>
      id
        ? api<SaveResult>(`/api/reglas/${id}`, { method: 'PUT', body })
        : api<SaveResult>('/api/reglas', { method: 'POST', body }),
    onSuccess: invalidate,
  });
}

export function useRuleStatus() {
  const invalidate = useInvalidateRules();
  return useMutation({
    mutationFn: ({ id, estado }: { id: string; estado: RuleStatus }) =>
      api<{ canceladas: number }>(`/api/reglas/${id}/estado`, { method: 'POST', body: { estado } }),
    onSuccess: invalidate,
  });
}

export function useDeleteRule() {
  const invalidate = useInvalidateRules();
  return useMutation({
    mutationFn: (id: string) => api<undefined>(`/api/reglas/${id}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  });
}

export function useSimulate() {
  return useMutation({
    mutationFn: (body: { definicion: RuleDefinition; registroId?: string }) =>
      api<Simulation>('/api/reglas/simular', { method: 'POST', body }),
  });
}

export function useExecutions(f: { regla?: string; estado?: ExecutionStatus }) {
  const p = new URLSearchParams();
  if (f.regla) p.set('regla', f.regla);
  if (f.estado) p.set('estado', f.estado);
  return useQuery({
    queryKey: ['ejecuciones', p.toString()],
    queryFn: () => api<ExecutionRow[]>(`/api/ejecuciones?${p.toString()}`),
    refetchInterval: 10_000,
  });
}

export function useExecution(id: string | undefined) {
  return useQuery({
    queryKey: ['ejecucion', id],
    queryFn: () => api<ExecutionDetail>(`/api/ejecuciones/${id ?? ''}`),
    enabled: !!id,
  });
}

export function useRetryExecution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api<undefined>(`/api/ejecuciones/${id}/reintentar`, { method: 'POST' }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['ejecuciones'] }),
        qc.invalidateQueries({ queryKey: ['ejecucion'] }),
      ]),
  });
}
