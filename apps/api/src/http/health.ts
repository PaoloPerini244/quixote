import { overallStatus, type DependencyStatus, type HealthResponse } from '@quixote/shared';

export interface HealthDeps {
  pingDb: () => Promise<boolean>;
  /** URL del servicio de IA; sin ella, `sin_configurar`. */
  iaUrl?: string;
  version: string;
  fetchFn?: typeof fetch;
  /** Menor que la espera del usuario: si la IA tarda, se informa caída y todo lo demás sigue. */
  iaTimeoutMs?: number;
}

async function checkIa(deps: HealthDeps): Promise<DependencyStatus> {
  if (!deps.iaUrl) return 'sin_configurar';
  try {
    const res = await (deps.fetchFn ?? fetch)(new URL('/salud', deps.iaUrl), {
      signal: AbortSignal.timeout(deps.iaTimeoutMs ?? 2000),
    });
    return res.ok ? 'ok' : 'caido';
  } catch {
    return 'caido';
  }
}

export async function checkHealth(deps: HealthDeps): Promise<HealthResponse> {
  const [baseOk, ia] = await Promise.all([deps.pingDb(), checkIa(deps)]);
  const base: DependencyStatus = baseOk ? 'ok' : 'caido';
  return { estado: overallStatus(base), base, ia, version: deps.version };
}
