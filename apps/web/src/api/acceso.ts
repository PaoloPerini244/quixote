import {
  miembroEquipoSchema,
  pedidoAdminSchema,
  sesionSchema,
  type PedidoAcceso,
  type Rol,
  type Sesion,
} from '@quixote/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { z } from 'zod';
import { api, ApiError } from './http.ts';

/** Sin sesión, `null` (no es un error: la pantalla manda a pedir acceso). */
async function sinSesionEsNull<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await promise;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return null;
    throw err;
  }
}

export function useSesion() {
  return useQuery({
    queryKey: ['sesion'],
    queryFn: () => sinSesionEsNull(api('/api/sesion', { schema: sesionSchema })),
  });
}

export function useVerComo() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (rol: Rol | null) =>
      api('/api/sesion/ver-como', { method: 'PUT', body: { rol }, schema: sesionSchema }),
    onSuccess: (sesion: Sesion) => {
      client.setQueryData(['sesion'], sesion);
      // Lo que se ve depende del rol: se vuelve a pedir todo lo demás.
      void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'sesion' });
    },
  });
}

export function useSalir() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api('/api/sesion', { method: 'DELETE' }),
    onSuccess: () => {
      client.clear();
    },
  });
}

export function useEquipo(enabled: boolean) {
  return useQuery({
    queryKey: ['equipo'],
    queryFn: () => api('/api/equipo', { schema: z.array(miembroEquipoSchema) }),
    enabled,
  });
}

export function usePedirAcceso() {
  return useMutation({
    mutationFn: (pedido: PedidoAcceso) =>
      api('/api/acceso/pedidos', { method: 'POST', body: pedido }),
  });
}

export function useCanjear() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (token: string) =>
      api('/api/acceso/invitacion', { method: 'POST', body: { token } }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['sesion'] }),
  });
}

// --- Dueño de la demo ---

export function useAdminSesion() {
  return useQuery({
    queryKey: ['admin', 'sesion'],
    queryFn: async () => (await sinSesionEsNull(api('/api/admin/sesion'))) !== null,
  });
}

export function useAdminEntrar() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (password: string) =>
      api('/api/admin/sesion', { method: 'POST', body: { password } }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin'] }),
  });
}

export function useAdminSalir() {
  const client = useQueryClient();
  const { message } = App.useApp();
  return useMutation({
    mutationFn: () => api('/api/sesion', { method: 'DELETE' }),
    onSuccess: () => {
      client.clear();
    },
    onError: (err) => void message.error(err.message),
  });
}

export function usePedidos(enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'pedidos'],
    queryFn: () => api('/api/admin/pedidos', { schema: z.array(pedidoAdminSchema) }),
    enabled,
  });
}

const invitacionSchema = z.object({ enlace: z.url(), venceEl: z.string() });

export function useAprobar() {
  const client = useQueryClient();
  const { message } = App.useApp();
  return useMutation({
    mutationFn: (id: string) =>
      api(`/api/admin/pedidos/${id}/invitacion`, { method: 'POST', schema: invitacionSchema }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin', 'pedidos'] }),
    onError: (err) => void message.error(err.message),
  });
}

export function useRechazar() {
  const client = useQueryClient();
  const { message } = App.useApp();
  return useMutation({
    mutationFn: (id: string) => api(`/api/admin/pedidos/${id}/rechazar`, { method: 'POST' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin', 'pedidos'] }),
    onError: (err) => void message.error(err.message),
  });
}
