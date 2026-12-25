import { createHmac, randomBytes } from 'node:crypto';

/** Token al azar de 256 bits, en base64url: va en el enlace o en la cookie, nunca en la base. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Lo que se guarda en la base: HMAC-SHA256 con SESSION_SECRET. Para tokens al azar alcanza un hash
 * rápido (no se pueden adivinar); la clave suma que una copia de la base sola no sirva para nada.
 */
export function hashSecret(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value).digest('hex');
}
