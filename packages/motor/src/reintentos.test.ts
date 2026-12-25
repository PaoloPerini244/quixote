import { describe, expect, it } from 'vitest';
import { proximoReintento } from './reintentos.js';

describe('reintentos', () => {
  const ahora = new Date('2026-12-01T12:00:00Z');

  it('espera 1 min, 5 min, 30 min, 2 h y 6 h, y después no reintenta más', () => {
    const minutos = [1, 2, 3, 4, 5].map(
      (i) => ((proximoReintento(i, ahora, () => 0)?.getTime() ?? 0) - ahora.getTime()) / 60_000,
    );
    expect(minutos).toEqual([1, 5, 30, 120, 360]);
    expect(proximoReintento(6, ahora)).toBeNull();
  });

  it('suma hasta un 20 % de azar para que no vuelvan todos juntos', () => {
    const t = proximoReintento(1, ahora, () => 0.999)?.getTime() ?? 0;
    expect(t - ahora.getTime()).toBeGreaterThan(60_000);
    expect(t - ahora.getTime()).toBeLessThan(72_001);
  });
});
