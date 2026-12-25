import { describe, expect, it } from 'vitest';
import { despertar, proximoHabil } from './esperas.js';
import type { HorarioHabil } from './tipos.js';

const horario: HorarioHabil = {
  zona: 'America/Argentina/Buenos_Aires',
  dias: [1, 2, 3, 4, 5],
  desde: 9,
  hasta: 18,
};

describe('esperas', () => {
  it('suma días, horas y minutos', () => {
    const ahora = new Date('2026-12-01T12:00:00Z');
    expect(
      despertar({ tipo: 'esperar', dias: 3, horas: 2, minutos: 30 }, ahora, horario).toISOString(),
    ).toBe('2026-12-04T14:30:00.000Z');
  });

  it('dentro del horario hábil no mueve nada', () => {
    const martes11 = new Date('2026-12-01T14:00:00Z'); // 11 h en Buenos Aires
    expect(proximoHabil(martes11, horario)).toEqual(martes11);
  });

  it('un sábado a la noche pasa al lunes a las 9 de la empresa', () => {
    const sabado = new Date('2026-12-06T02:00:00Z'); // sábado 5, 23 h en Buenos Aires
    expect(proximoHabil(sabado, horario).toISOString()).toBe('2026-12-07T12:00:00.000Z');
  });

  it('de madrugada en día hábil espera a la apertura del mismo día', () => {
    const miercoles3 = new Date('2026-12-02T06:00:00Z'); // 3 h en Buenos Aires
    expect(proximoHabil(miercoles3, horario).toISOString()).toBe('2026-12-02T12:00:00.000Z');
  });

  it('respeta el cambio de horario de la zona', () => {
    const madrid: HorarioHabil = { ...horario, zona: 'Europe/Madrid' };
    // Sábado 28 de marzo de 2026 a la noche; el domingo 29 cambia a horario de verano (UTC+2).
    expect(proximoHabil(new Date('2026-03-28T22:00:00Z'), madrid).toISOString()).toBe(
      '2026-03-30T07:00:00.000Z',
    );
  });
});
