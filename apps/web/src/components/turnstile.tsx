import { useEffect, useLayoutEffect, useRef } from 'react';
import { useThemeMode } from '../theme-mode.tsx';

/** Sin clave propia, la de pruebas de Cloudflare: siempre aprueba (local, CI y E2E). */
const SITE_KEY =
  (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ?? '1x00000000000000000000AA';
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let cargando: Promise<TurnstileApi> | undefined;
function cargarTurnstile(): Promise<TurnstileApi> {
  cargando ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => {
      if (window.turnstile) resolve(window.turnstile);
      else reject(new Error('Turnstile no cargó'));
    };
    script.onerror = () => {
      cargando = undefined;
      reject(new Error('Turnstile no cargó'));
    };
    document.head.append(script);
  });
  return cargando;
}

/** Widget de Cloudflare Turnstile: avisa el token cuando lo resuelve y `null` cuando vence. */
export function Turnstile({ onToken }: { onToken: (token: string | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { mode } = useThemeMode();
  const onTokenRef = useRef(onToken);
  useLayoutEffect(() => {
    onTokenRef.current = onToken;
  });

  useEffect(() => {
    let id: string | undefined;
    let vivo = true;
    void cargarTurnstile()
      .then((turnstile) => {
        if (!vivo || !ref.current) return;
        id = turnstile.render(ref.current, {
          sitekey: SITE_KEY,
          theme: mode,
          language: 'es',
          callback: (token: string) => {
            onTokenRef.current(token);
          },
          'expired-callback': () => {
            onTokenRef.current(null);
          },
          'error-callback': () => {
            onTokenRef.current(null);
          },
        });
      })
      .catch(() => {
        onTokenRef.current(null);
      });
    return () => {
      vivo = false;
      if (id) window.turnstile?.remove(id);
    };
  }, [mode]);

  return <div ref={ref} style={{ minHeight: 65 }} />;
}
