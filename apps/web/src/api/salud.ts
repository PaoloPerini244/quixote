import { HEALTH_PATH, healthResponseSchema, type HealthResponse } from '@quixote/shared';
import { useQuery } from '@tanstack/react-query';

/** /api/salud responde 503 con el mismo cuerpo si la base no anda: se lee igual. */
export async function fetchHealth(fetchFn: typeof fetch = fetch): Promise<HealthResponse> {
  const res = await fetchFn(HEALTH_PATH);
  return healthResponseSchema.parse(await res.json());
}

export function useHealth() {
  return useQuery({ queryKey: ['salud'], queryFn: () => fetchHealth(), refetchInterval: 30_000 });
}
