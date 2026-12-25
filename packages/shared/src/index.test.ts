import { describe, expect, it } from 'vitest';
import { healthResponseSchema, overallStatus } from './index.js';

describe('salud', () => {
  it('queda degradada solo si falla la base', () => {
    expect(overallStatus('ok')).toBe('ok');
    expect(overallStatus('caido')).toBe('degradado');
    expect(overallStatus('sin_configurar')).toBe('degradado');
  });

  it('valida la respuesta de /api/salud', () => {
    const ok = { estado: 'ok', base: 'ok', ia: 'caido', version: 'dev' };
    expect(healthResponseSchema.parse(ok)).toEqual(ok);
    expect(() => healthResponseSchema.parse({ ...ok, ia: 'raro' })).toThrow();
  });
});
