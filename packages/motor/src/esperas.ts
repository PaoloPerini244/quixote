import type { HorarioHabil, Paso } from './tipos.js';

/** Tope técnico igual para todos los planes (decisión 0009). */
export const MAX_ESPERA_DIAS = 90;

export function duracionMs(paso: Extract<Paso, { tipo: 'esperar' }>): number {
  return ((paso.dias ?? 0) * 24 * 60 + (paso.horas ?? 0) * 60 + (paso.minutos ?? 0)) * 60_000;
}

interface Local {
  anio: number;
  mes: number;
  dia: number;
  hora: number;
  minuto: number;
  semana: number;
}

const SEMANA = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 } as const;

/** La fecha y hora de pared en la zona de la empresa. */
function local(fecha: Date, zona: string): Local {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: zona,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      weekday: 'short',
    })
      .formatToParts(fecha)
      .map((p) => [p.type, p.value]),
  );
  return {
    anio: Number(partes.year),
    mes: Number(partes.month),
    dia: Number(partes.day),
    hora: Number(partes.hour),
    minuto: Number(partes.minute),
    semana: SEMANA[partes.weekday as keyof typeof SEMANA],
  };
}

/** El instante en que en `zona` son las `hora`:00 del día local dado (corrige el desfasaje dos veces por el cambio de horario). */
function instante(anio: number, mes: number, dia: number, hora: number, zona: string): Date {
  const deseado = Date.UTC(anio, mes - 1, dia, hora);
  let t = deseado;
  for (let i = 0; i < 2; i++) {
    const l = local(new Date(t), zona);
    const visto = Date.UTC(l.anio, l.mes - 1, l.dia, l.hora, l.minuto);
    t += deseado - visto;
  }
  return new Date(t);
}

/**
 * El primer momento hábil desde `fecha`: si ya está dentro del horario, la misma; si no, el
 * próximo día hábil a la hora de apertura. Evita mandar un mail un domingo a las 3 de la mañana.
 */
export function proximoHabil(fecha: Date, horario: HorarioHabil): Date {
  let actual = fecha;
  for (let i = 0; i < 15; i++) {
    const l = local(actual, horario.zona);
    const diaHabil = horario.dias.includes(l.semana);
    if (diaHabil && l.hora >= horario.desde && l.hora < horario.hasta) return actual;
    if (diaHabil && l.hora < horario.desde)
      return instante(l.anio, l.mes, l.dia, horario.desde, horario.zona);
    // Mañana a la apertura (Date.UTC acomoda el fin de mes).
    const manana = new Date(Date.UTC(l.anio, l.mes - 1, l.dia + 1));
    actual = instante(
      manana.getUTCFullYear(),
      manana.getUTCMonth() + 1,
      manana.getUTCDate(),
      horario.desde,
      horario.zona,
    );
  }
  return actual;
}

/** Cuándo despierta una espera: la duración y, si es «hábil», el próximo momento hábil. */
export function despertar(
  paso: Extract<Paso, { tipo: 'esperar' }>,
  ahora: Date,
  horario: HorarioHabil,
): Date {
  const fin = new Date(ahora.getTime() + duracionMs(paso));
  return paso.habil ? proximoHabil(fin, horario) : fin;
}
