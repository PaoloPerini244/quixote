import { describe, expect, it } from 'vitest';
import { parseConfig, parseOwnerUrl } from './env.js';

const base = { DATABASE_URL: 'postgresql://app:x@localhost:5432/quixote' };

describe('parseConfig', () => {
  it('aplica valores por defecto', () => {
    expect(parseConfig(base)).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3010,
      APP_VERSION: 'dev',
    });
  });

  it('rechaza una URL de base que no es de Postgres', () => {
    expect(() => parseConfig({ DATABASE_URL: 'mysql://localhost/x' })).toThrow(/DATABASE_URL/);
  });

  it('en producción exige SESSION_SECRET y la clave real de Turnstile', () => {
    expect(() => parseConfig({ ...base, NODE_ENV: 'production' })).toThrow(
      /SESSION_SECRET.*TURNSTILE_SECRET_KEY/,
    );
    const prod = parseConfig({
      ...base,
      NODE_ENV: 'production',
      SESSION_SECRET: 'x'.repeat(32),
      TURNSTILE_SECRET_KEY: '0x4AAA-real',
    });
    expect(prod.TURNSTILE_SECRET_KEY).toBe('0x4AAA-real');
  });

  it('acepta solo un hash argon2id como contraseña del dueño', () => {
    expect(() => parseConfig({ ...base, OWNER_PASSWORD_HASH: 'texto-plano' })).toThrow(
      /OWNER_PASSWORD_HASH/,
    );
  });

  it('rechaza una IA_URL inválida', () => {
    expect(() => parseConfig({ ...base, IA_URL: 'no-es-url' })).toThrow(/IA_URL/);
  });
});

describe('parseOwnerUrl', () => {
  it('usa DATABASE_URL_OWNER y, si falta, DATABASE_URL', () => {
    expect(parseOwnerUrl({ ...base, DATABASE_URL_OWNER: 'postgres://owner@h/db' })).toBe(
      'postgres://owner@h/db',
    );
    expect(parseOwnerUrl(base)).toBe(base.DATABASE_URL);
    expect(() => parseOwnerUrl({})).toThrow(/DATABASE_URL_OWNER/);
  });
});
