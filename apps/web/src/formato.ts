const pesosFmt = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  maximumFractionDigits: 0,
});

/** 150000 → «$ 150.000». */
export const pesos = (n: number | null | undefined) => (n == null ? '—' : pesosFmt.format(n));

/** `YYYY-MM-DD` → «23/12/2026», sin pasar por la zona horaria. */
export function fecha(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d ?? ''}/${m ?? ''}/${a ?? ''}`;
}

/** El día de un instante en la zona de Buenos Aires, como `YYYY-MM-DD`. */
export const diaDe = (instante: string | Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(
    new Date(instante),
  );

/** Hoy en la zona de Buenos Aires, como `YYYY-MM-DD`. */
export const hoy = () => diaDe(new Date());
