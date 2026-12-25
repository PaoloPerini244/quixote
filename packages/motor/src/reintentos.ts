/**
 * Reintentos (⚙️ Motor de reglas › «Reintentos», decisión 0009). La primera pregunta ante una
 * falla es si vale la pena reintentar: una falla temporal (el servicio no responde) sí; una
 * permanente (dirección inválida, el registro se borró) no.
 */

/** Falla que no se arregla reintentando: la ejecución queda fallida enseguida. */
export class FallaPermanente extends Error {
  override name = 'FallaPermanente';
}

/** Falla temporal: se reintenta más tarde. Cualquier error que no sea `FallaPermanente` cuenta así. */
export class FallaTemporal extends Error {
  override name = 'FallaTemporal';
}

/** 1 min, 5 min, 30 min, 2 h y 6 h: 5 intentos en total después del primero que falla. */
export const ESPERAS_REINTENTO_MS = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000] as const;
export const MAX_REINTENTOS = ESPERAS_REINTENTO_MS.length;

export function esPermanente(err: unknown): boolean {
  return err instanceof FallaPermanente;
}

/**
 * Cuándo volver a probar después del intento número `intento` (1 = falló la primera vez), o null
 * si ya no quedan. Se le suma hasta un 20 % de azar para que mil reintentos no vuelvan todos en
 * el mismo segundo.
 */
export function proximoReintento(
  intento: number,
  ahora: Date,
  azar: () => number = Math.random,
): Date | null {
  const base = ESPERAS_REINTENTO_MS[intento - 1];
  if (base === undefined) return null;
  return new Date(ahora.getTime() + base + Math.floor(base * 0.2 * azar()));
}
