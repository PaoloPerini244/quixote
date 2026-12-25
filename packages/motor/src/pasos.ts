import { despertar } from './esperas.js';
import { esPermanente, proximoReintento } from './reintentos.js';
import type { HorarioHabil, Paso, ResultadoAccion } from './tipos.js';

/** Un renglón del registro de pasos (`execution_steps`). */
export interface Bitacora {
  indice: number;
  tipo: Paso['tipo'];
  estado: 'hecho' | 'fallo' | 'esperando';
  resumen?: string;
  ref?: { tabla: string; id: string };
  error?: string;
  ms: number;
}

export type Desenlace =
  | { estado: 'completada' }
  | { estado: 'esperando'; siguiente: number; despierta: Date }
  | { estado: 'reintentando'; siguiente: number; despierta: Date; intentos: number; error: string }
  | { estado: 'fallida'; siguiente: number; intentos: number; error: string };

export interface EntradaPasos {
  pasos: Paso[];
  /** Desde qué paso seguir (0 al empezar, el siguiente a la espera al despertar, el que falló al reintentar). */
  desde: number;
  /** Pasos que ya salieron bien en un intento anterior: no se repiten. */
  hechos: ReadonlySet<number>;
  /** Intentos fallidos del paso actual hasta ahora. */
  intentos: number;
  ahora: Date;
  horario: HorarioHabil;
  correrAccion(indice: number, paso: Extract<Paso, { tipo: 'accion' }>): Promise<ResultadoAccion>;
  anotar(b: Bitacora): Promise<void>;
  reloj?: () => number;
  azar?: () => number;
}

const mensaje = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500);

/**
 * La máquina de estados de una ejecución, sin base de datos: corre los pasos en orden y dice cómo
 * quedó. La capa de SQL guarda el resultado. Separarla así permite probar idempotencia, esperas y
 * reintentos con tests rápidos, sin Postgres.
 */
export async function correrPasos(e: EntradaPasos): Promise<Desenlace> {
  const reloj = e.reloj ?? Date.now;
  let intentos = e.intentos;
  for (let i = e.desde; i < e.pasos.length; i++) {
    const paso = e.pasos[i];
    if (!paso || e.hechos.has(i)) continue;
    const inicio = reloj();
    if (paso.tipo === 'esperar') {
      const despierta = despertar(paso, e.ahora, e.horario);
      await e.anotar({
        indice: i,
        tipo: 'esperar',
        estado: 'esperando',
        resumen: `Hasta ${despierta.toISOString()}`,
        ms: 0,
      });
      return { estado: 'esperando', siguiente: i + 1, despierta };
    }
    try {
      const r = await e.correrAccion(i, paso);
      await e.anotar({
        indice: i,
        tipo: 'accion',
        estado: 'hecho',
        resumen: r.resumen,
        ...(r.ref ? { ref: r.ref } : {}),
        ms: reloj() - inicio,
      });
      intentos = 0;
    } catch (err) {
      const error = mensaje(err);
      await e.anotar({ indice: i, tipo: 'accion', estado: 'fallo', error, ms: reloj() - inicio });
      intentos += 1;
      if (esPermanente(err)) return { estado: 'fallida', siguiente: i, intentos, error };
      const despierta = proximoReintento(intentos, e.ahora, e.azar);
      if (!despierta) return { estado: 'fallida', siguiente: i, intentos, error };
      return { estado: 'reintentando', siguiente: i, despierta, intentos, error };
    }
  }
  return { estado: 'completada' };
}
