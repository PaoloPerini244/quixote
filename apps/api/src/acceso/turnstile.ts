/** Verifica el token del widget de Turnstile; en el CI y los tests se inyecta uno falso. */
export type TurnstileVerifier = (token: string, ip: string | undefined) => Promise<boolean>;

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function createTurnstileVerifier(
  secret: string,
  fetchFn: typeof fetch = fetch,
): TurnstileVerifier {
  return async (token, ip) => {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set('remoteip', ip);
    try {
      const res = await fetchFn(SITEVERIFY, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(5000),
      });
      const data = (await res.json()) as { success?: unknown };
      return data.success === true;
    } catch {
      return false;
    }
  };
}
