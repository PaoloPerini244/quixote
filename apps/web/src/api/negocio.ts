import type {
  Cliente,
  ClienteInput,
  Cronometro,
  EmpresaInput,
  Hora,
  HoraInput,
  Presupuesto,
  PresupuestoInput,
  ProyectoDetalle,
  ProyectoInput,
  ProyectoResumen,
  PuestaEnMarcha,
  Servicio,
  ServicioInput,
} from '@quixote/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { api } from './http.ts';

type Metodo = 'POST' | 'PUT' | 'DELETE';

/**
 * Mutación que, al terminar bien, vuelve a pedir las consultas que empiezan con esas claves
 * (crear un proyecto cambia la lista de proyectos, la de clientes y la de horas).
 */
export function useAccion<V, R = unknown>(
  armar: (v: V) => { path: string; method: Metodo; body?: unknown },
  claves: string[],
  alFallar?: (err: Error) => void,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => {
      const { path, ...options } = armar(v);
      return api<R>(path, options);
    },
    onSuccess: () =>
      client.invalidateQueries({ predicate: (q) => claves.includes(String(q.queryKey[0])) }),
    ...(alFallar && { onError: alFallar }),
  });
}

/** Lo mismo, y si falla muestra el mensaje: para las pantallas que no lo muestran por su cuenta. */
function useAccionConAviso<V, R = unknown>(
  armar: (v: V) => { path: string; method: Metodo; body?: unknown },
  claves: string[],
) {
  const { message } = App.useApp();
  return useAccion<V, R>(armar, claves, (err) => void message.error(err.message));
}

// --- P0 ---
export const usePuestaEnMarcha = (enabled = true) =>
  useQuery({
    queryKey: ['puesta'],
    queryFn: () => api<PuestaEnMarcha>('/api/puesta-en-marcha'),
    enabled,
  });
export const useGuardarEmpresa = () =>
  useAccion((body: EmpresaInput) => ({ path: '/api/empresa', method: 'PUT', body }), ['puesta']);
export const useServicios = (enabled = true) =>
  useQuery({ queryKey: ['servicios'], queryFn: () => api<Servicio[]>('/api/servicios'), enabled });
export const useGuardarServicio = () =>
  useAccionConAviso(
    ({ id, ...body }: ServicioInput & { id?: string | undefined }) => ({
      path: id ? `/api/servicios/${id}` : '/api/servicios',
      method: id ? 'PUT' : 'POST',
      body,
    }),
    ['servicios', 'puesta'],
  );

// --- Clientes y presupuestos ---
export const useClientes = (enabled = true) =>
  useQuery({ queryKey: ['clientes'], queryFn: () => api<Cliente[]>('/api/clientes'), enabled });
export const useGuardarCliente = () =>
  useAccion(
    ({ id, ...body }: ClienteInput & { id?: string | undefined }) => ({
      path: id ? `/api/clientes/${id}` : '/api/clientes',
      method: id ? 'PUT' : 'POST',
      body,
    }),
    ['clientes', 'puesta'],
  );
export const useImportarClientes = () =>
  useAccionConAviso<ClienteInput[], { importados: number; salteados: number }>(
    (clientes) => ({ path: '/api/clientes/importar', method: 'POST', body: { clientes } }),
    ['clientes', 'puesta'],
  );
export const usePresupuestos = () =>
  useQuery({ queryKey: ['presupuestos'], queryFn: () => api<Presupuesto[]>('/api/presupuestos') });
export const useCrearPresupuesto = () =>
  useAccionConAviso(
    (body: PresupuestoInput) => ({ path: '/api/presupuestos', method: 'POST', body }),
    ['presupuestos'],
  );
export const useEstadoPresupuesto = () =>
  useAccionConAviso(
    ({ id, estado }: { id: string; estado: 'enviado' | 'rechazado' }) => ({
      path: `/api/presupuestos/${id}/estado`,
      method: 'PUT',
      body: { estado },
    }),
    ['presupuestos'],
  );
export const useAceptarPresupuesto = () =>
  useAccionConAviso<string, { proyectoId: string }>(
    (id) => ({ path: `/api/presupuestos/${id}/aceptar`, method: 'POST' }),
    ['presupuestos', 'proyectos', 'clientes', 'horas-proyectos'],
  );

// --- P1 · Proyectos ---
export const useProyectos = () =>
  useQuery({ queryKey: ['proyectos'], queryFn: () => api<ProyectoResumen[]>('/api/proyectos') });
export const useProyecto = (id: string) =>
  useQuery({
    queryKey: ['proyectos', id],
    queryFn: () => api<ProyectoDetalle>(`/api/proyectos/${id}`),
  });
export const useGuardarProyecto = () =>
  useAccionConAviso<ProyectoInput & { id?: string | undefined }, { id: string }>(
    ({ id, ...body }) => ({
      path: id ? `/api/proyectos/${id}` : '/api/proyectos',
      method: id ? 'PUT' : 'POST',
      body,
    }),
    ['proyectos', 'clientes', 'horas-proyectos'],
  );
export const useEstadoProyecto = () =>
  useAccionConAviso(
    ({ id, estado }: { id: string; estado: ProyectoDetalle['estado'] }) => ({
      path: `/api/proyectos/${id}/estado`,
      method: 'PUT',
      body: { estado },
    }),
    ['proyectos', 'horas-proyectos'],
  );
export const useAgregarTarea = (proyectoId: string) =>
  useAccionConAviso(
    (body: { nombre: string; horasEstimadas?: number }) => ({
      path: `/api/proyectos/${proyectoId}/tareas`,
      method: 'POST',
      body,
    }),
    ['proyectos', 'horas-proyectos'],
  );
export const useMarcarTarea = (proyectoId: string) =>
  useAccionConAviso(
    ({ tareaId, hecha }: { tareaId: string; hecha: boolean }) => ({
      path: `/api/proyectos/${proyectoId}/tareas/${tareaId}`,
      method: 'PUT',
      body: { hecha },
    }),
    ['proyectos', 'horas-proyectos'],
  );
export const useMarcarHito = (proyectoId: string) =>
  useAccionConAviso(
    ({ hitoId, estado }: { hitoId: string; estado: 'pendiente' | 'cumplido' }) => ({
      path: `/api/proyectos/${proyectoId}/hitos/${hitoId}`,
      method: 'PUT',
      body: { estado },
    }),
    ['proyectos', 'facturable'],
  );
export const useAgregarHito = (proyectoId: string) =>
  useAccionConAviso(
    (body: { nombre: string; monto: number; fecha?: string }) => ({
      path: `/api/proyectos/${proyectoId}/hitos`,
      method: 'POST',
      body,
    }),
    ['proyectos'],
  );

// --- P2 · Horas ---
export interface ProyectoParaCargar {
  id: string;
  nombre: string;
  tareas: { id: string; nombre: string }[];
}
export const useHoras = (desde: string, alcance: 'mias' | 'equipo', enabled = true) =>
  useQuery({
    queryKey: ['horas', desde, alcance],
    queryFn: () => api<Hora[]>(`/api/horas?desde=${desde}&alcance=${alcance}`),
    enabled,
  });
export const useParaCargar = (enabled = true) =>
  useQuery({
    queryKey: ['horas-proyectos'],
    queryFn: () => api<ProyectoParaCargar[]>('/api/horas/proyectos'),
    enabled,
  });
const CLAVES_HORAS = ['horas', 'proyectos', 'cronometro', 'facturable'];
export const useGuardarHora = () =>
  useAccionConAviso(
    ({ id, ...body }: HoraInput & { id?: string | undefined }) => ({
      path: id ? `/api/horas/${id}` : '/api/horas',
      method: id ? 'PUT' : 'POST',
      body,
    }),
    CLAVES_HORAS,
  );
export const useBorrarHora = () =>
  useAccionConAviso((id: string) => ({ path: `/api/horas/${id}`, method: 'DELETE' }), CLAVES_HORAS);
export const useEnviarSemana = () =>
  useAccionConAviso<string, { enviadas: number }>(
    (desde) => ({ path: '/api/horas/enviar', method: 'POST', body: { desde } }),
    CLAVES_HORAS,
  );
export const useRevisarHoras = () =>
  useAccionConAviso<{ ids: string[]; aprobar: boolean; motivo?: string }, { revisadas: number }>(
    (body) => ({ path: '/api/horas/revisar', method: 'POST', body }),
    CLAVES_HORAS,
  );
export const useCronometro = (enabled = true) =>
  useQuery({
    queryKey: ['cronometro'],
    queryFn: () => api<Cronometro | null>('/api/cronometro'),
    enabled,
  });
export const useIniciarCronometro = () =>
  useAccionConAviso(
    (body: { proyectoId: string; tareaId?: string; descripcion?: string }) => ({
      path: '/api/cronometro',
      method: 'POST',
      body,
    }),
    CLAVES_HORAS,
  );
export const usePararCronometro = () =>
  useAccionConAviso<undefined, { minutos: number }>(
    () => ({ path: '/api/cronometro/parar', method: 'POST', body: {} }),
    CLAVES_HORAS,
  );
export const useDescartarCronometro = () =>
  useAccionConAviso<undefined>(() => ({ path: '/api/cronometro', method: 'DELETE' }), CLAVES_HORAS);
