import { validarRegla } from '@paoloperini/motor';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { crearCatalogoQuixote, PLANTILLAS, rellenar } from './catalogo.js';
import { normalizar } from './adaptador.js';
import { createMotorJobs, type Cola, type MotorJobs } from './cola.js';
import { enZona, semanaDe } from './programador.js';

const catalogo = crearCatalogoQuixote({ mailer: null, borradorHito: null });

describe('catálogo de Quixote', () => {
  it.each(PLANTILLAS.map((p) => [p.clave, p] as const))(
    'la plantilla %s es válida para el motor',
    (_clave, p) => {
      expect(validarRegla(p.definicion, catalogo)).toEqual([]);
    },
  );

  it('incluye los avisos que esperaban al motor y las reglas del banco', () => {
    expect(PLANTILLAS.map((p) => p.clave)).toEqual(
      expect.arrayContaining([
        'consumo_80',
        'horas_enviadas',
        'semana_sin_horas',
        'cronometro_olvidado',
        'comision_bancaria',
        'impuesto_debitos_creditos',
      ]),
    );
  });

  it('rellena los campos del registro en los textos', () => {
    expect(
      rellenar('{nombre} al {consumo_pct} % ({nada})', { nombre: 'Web', consumo_pct: 82 }),
    ).toBe('Web al 82 % (—)');
  });

  it('las descripciones del banco se comparan sin acentos ni mayúsculas', () => {
    expect(normalizar('COMISIÓN Mantenimiento')).toBe('comision mantenimiento');
  });
});

describe('programador', () => {
  it('usa la hora de la cuenta (Buenos Aires), no la del servidor', () => {
    // Viernes 20:30 UTC = viernes 17:30 en Buenos Aires.
    expect(enZona(new Date('2026-12-25T20:30:00Z'))).toEqual({
      dia: 5,
      hora: 17,
      fecha: '2026-12-25',
    });
    // Sábado 01:00 UTC = viernes 22 h en Buenos Aires.
    expect(enZona(new Date('2026-12-26T01:00:00Z')).dia).toBe(5);
  });

  it('calcula el lunes y el viernes de la semana', () => {
    expect(semanaDe('2026-12-25', 5)).toEqual({ lunes: '2026-12-21', viernes: '2026-12-25' });
    expect(semanaDe('2026-12-27', 0)).toEqual({ lunes: '2026-12-21', viernes: '2026-12-25' });
  });
});

describe('cola del motor', () => {
  const logger = pino({ level: 'silent' });
  const motor: MotorJobs = {
    eventosPendientes: vi.fn().mockResolvedValue([{ id: 'ev', orgId: 'org' }]),
    ejecucionesVencidas: vi.fn().mockResolvedValue([]),
    despachar: vi.fn().mockResolvedValue([]),
    correr: vi.fn(),
    revisarInactividad: vi.fn(),
  };

  it('el barrido encola cada evento agrupado por cuenta', async () => {
    const send = vi.fn().mockResolvedValue('id');
    const jobs = createMotorJobs({
      cola: { send } as unknown as Cola,
      motor,
      horarias: {
        programar: vi.fn(),
        purgarVencidas: vi.fn(),
        recordarCobranzas: vi.fn(),
        ejecucionesPendientes: vi.fn().mockResolvedValue([]),
      },
      logger,
    });
    await jobs.barrer();
    expect(send).toHaveBeenCalledWith(
      'motor-evento',
      { orgId: 'org', eventoId: 'ev' },
      { singletonKey: 'ev', group: { id: 'org' } },
    );
  });

  it('si una tarea horaria falla, las otras corren igual', async () => {
    const recordarCobranzas = vi.fn().mockResolvedValue(0);
    const jobs = createMotorJobs({
      cola: {} as Cola,
      motor,
      horarias: {
        programar: vi.fn().mockRejectedValue(new Error('caída')),
        purgarVencidas: vi.fn().mockResolvedValue(0),
        recordarCobranzas,
        ejecucionesPendientes: vi.fn().mockResolvedValue([]),
      },
      logger,
    });
    await jobs.cadaHora();
    expect(recordarCobranzas).toHaveBeenCalledOnce();
  });

  it('cada hora vuelve a encolar las ejecuciones que quedaron pendientes', async () => {
    const send = vi.fn().mockResolvedValue('id');
    const jobs = createMotorJobs({
      cola: { send } as unknown as Cola,
      motor,
      horarias: {
        programar: vi.fn(),
        purgarVencidas: vi.fn(),
        recordarCobranzas: vi.fn(),
        ejecucionesPendientes: vi.fn().mockResolvedValue([{ id: 'ej', orgId: 'org' }]),
      },
      logger,
    });
    await jobs.cadaHora();
    expect(send).toHaveBeenCalledWith(
      'motor-ejecucion',
      { orgId: 'org', ejecucionId: 'ej' },
      { singletonKey: 'ej', group: { id: 'org' } },
    );
  });
});
