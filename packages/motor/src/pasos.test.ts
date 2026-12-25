import { describe, expect, it, vi } from 'vitest';
import { correrPasos, type Bitacora, type EntradaPasos } from './pasos.js';
import { FallaPermanente } from './reintentos.js';
import type { HorarioHabil, Paso } from './tipos.js';

const horario: HorarioHabil = { zona: 'UTC', dias: [0, 1, 2, 3, 4, 5, 6], desde: 0, hasta: 24 };
const ahora = new Date('2026-12-01T12:00:00Z');
const accion = (clave: string): Paso => ({ tipo: 'accion', accion: clave, params: {} });

function entrada(pasos: Paso[], extra: Partial<EntradaPasos> = {}) {
  const bitacora: Bitacora[] = [];
  const correrAccion = vi.fn((i: number) => Promise.resolve({ resumen: `paso ${String(i)}` }));
  return {
    bitacora,
    correrAccion,
    e: {
      pasos,
      desde: 0,
      hechos: new Set<number>(),
      intentos: 0,
      ahora,
      horario,
      correrAccion,
      anotar: (b: Bitacora) => {
        bitacora.push(b);
        return Promise.resolve();
      },
      azar: () => 0,
      ...extra,
    } satisfies EntradaPasos,
  };
}

describe('correrPasos', () => {
  it('corre los pasos en orden y termina completada', async () => {
    const { e, correrAccion, bitacora } = entrada([accion('a'), accion('b')]);
    expect(await correrPasos(e)).toEqual({ estado: 'completada' });
    expect(correrAccion).toHaveBeenCalledTimes(2);
    expect(bitacora.map((b) => b.estado)).toEqual(['hecho', 'hecho']);
  });

  it('una espera duerme la ejecución con su fecha y sigue desde el paso de después', async () => {
    const pasos: Paso[] = [accion('a'), { tipo: 'esperar', dias: 3 }, accion('b')];
    const { e, correrAccion } = entrada(pasos);
    const r = await correrPasos(e);
    expect(r).toEqual({
      estado: 'esperando',
      siguiente: 2,
      despierta: new Date('2026-12-04T12:00:00Z'),
    });
    expect(correrAccion).toHaveBeenCalledTimes(1);

    const despues = entrada(pasos, { desde: 2, hechos: new Set([0]) });
    expect(await correrPasos(despues.e)).toEqual({ estado: 'completada' });
    expect(despues.correrAccion).toHaveBeenCalledTimes(1);
    expect(despues.correrAccion).toHaveBeenCalledWith(2, pasos[2]);
  });

  it('idempotencia: al reintentar no repite los pasos que ya salieron bien', async () => {
    const { e, correrAccion } = entrada([accion('a'), accion('b'), accion('c')], {
      desde: 1,
      hechos: new Set([0, 1]),
    });
    expect(await correrPasos(e)).toEqual({ estado: 'completada' });
    expect(correrAccion).toHaveBeenCalledTimes(1);
    expect(correrAccion).toHaveBeenCalledWith(2, expect.anything());
  });

  it('una falla temporal queda para reintentar desde ese paso, con espera creciente', async () => {
    const { e } = entrada([accion('a'), accion('b')], { intentos: 1 });
    e.correrAccion = vi.fn((i: number) =>
      i === 1
        ? Promise.reject(new Error('El servicio no responde'))
        : Promise.resolve({ resumen: 'ok' }),
    );
    const r = await correrPasos(e);
    expect(r).toMatchObject({ estado: 'reintentando', siguiente: 1, intentos: 1 });
    // El paso 0 salió bien y reinicia la cuenta; el paso 1 falla por primera vez: 1 minuto.
    if (r.estado === 'reintentando') expect(r.despierta.getTime() - ahora.getTime()).toBe(60_000);
  });

  it('agotados los 5 reintentos, queda fallida', async () => {
    const { e } = entrada([accion('a')], { intentos: 5 });
    e.correrAccion = () => Promise.reject(new Error('Sigue caído'));
    expect(await correrPasos(e)).toEqual({
      estado: 'fallida',
      siguiente: 0,
      intentos: 6,
      error: 'Sigue caído',
    });
  });

  it('una falla permanente no se reintenta', async () => {
    const { e, bitacora } = entrada([accion('a'), accion('b')]);
    e.correrAccion = () => Promise.reject(new FallaPermanente('El contacto no tiene mail'));
    expect(await correrPasos(e)).toMatchObject({ estado: 'fallida', siguiente: 0, intentos: 1 });
    expect(bitacora).toEqual([
      expect.objectContaining({ estado: 'fallo', error: 'El contacto no tiene mail' }),
    ]);
  });
});
