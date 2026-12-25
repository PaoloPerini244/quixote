import type { Condicion, GrupoCondiciones, Registro, TrazaCondicion } from './tipos.js';

/** Lee `a.b.c` de un registro; undefined si algún tramo falta. */
export function leerCampo(registro: Registro, campo: string): unknown {
  let actual: unknown = registro;
  for (const parte of campo.split('.')) {
    if (actual === null || typeof actual !== 'object') return undefined;
    actual = (actual as Record<string, unknown>)[parte];
  }
  return actual;
}

const vacio = (v: unknown) =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** Fechas y números se comparan como números; el resto, como texto sin mayúsculas. */
function comparable(v: unknown): number | string {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  if (typeof v === 'string' && !Number.isNaN(Date.parse(v)) && /^\d{4}-\d{2}-\d{2}/.test(v))
    return Date.parse(v);
  return String(v).toLowerCase();
}

function iguales(a: unknown, b: unknown): boolean {
  if (vacio(a) && vacio(b)) return true;
  if (vacio(a) || vacio(b)) return false;
  return comparable(a) === comparable(b);
}

function contiene(actual: unknown, valor: unknown): boolean {
  if (Array.isArray(actual)) return actual.some((item) => iguales(item, valor));
  if (typeof actual === 'string') return actual.toLowerCase().includes(String(valor).toLowerCase());
  return false;
}

export function cumple(c: Condicion, actual: unknown): boolean {
  switch (c.op) {
    case 'igual':
      return iguales(actual, c.valor);
    case 'distinto':
      return !iguales(actual, c.valor);
    case 'mayor':
    case 'mayor_igual':
    case 'menor':
    case 'menor_igual': {
      if (vacio(actual)) return false;
      const a = comparable(actual);
      const b = comparable(c.valor);
      if (typeof a !== typeof b) return false;
      if (c.op === 'mayor') return a > b;
      if (c.op === 'mayor_igual') return a >= b;
      if (c.op === 'menor') return a < b;
      return a <= b;
    }
    case 'contiene':
      return contiene(actual, c.valor);
    case 'no_contiene':
      return !contiene(actual, c.valor);
    case 'en':
      return Array.isArray(c.valor) && c.valor.some((v) => iguales(actual, v));
    case 'vacio':
      return vacio(actual);
    case 'no_vacio':
      return !vacio(actual);
  }
}

const esGrupo = (x: Condicion | GrupoCondiciones): x is GrupoCondiciones =>
  'todas' in x || 'alguna' in x;

/**
 * Evalúa las condiciones contra el registro y devuelve, además del resultado, cada condición con
 * el valor que tenía: es lo que muestran el historial («monto = 650.000 > 500.000 ✔») y la
 * simulación. Se evalúan todas (sin cortar en la primera) para que la traza quede completa.
 */
export function evaluar(
  grupo: GrupoCondiciones | undefined,
  registro: Registro,
): { ok: boolean; traza: TrazaCondicion[] } {
  if (!grupo) return { ok: true, traza: [] };
  const traza: TrazaCondicion[] = [];
  const visitar = (g: GrupoCondiciones): boolean => {
    const items = 'todas' in g ? g.todas : g.alguna;
    const resultados = items.map((item) => {
      if (esGrupo(item)) return visitar(item);
      const actual = leerCampo(registro, item.campo);
      const ok = cumple(item, actual);
      traza.push({ campo: item.campo, op: item.op, valor: item.valor, actual, ok });
      return ok;
    });
    if (resultados.length === 0) return true;
    return 'todas' in g ? resultados.every(Boolean) : resultados.some(Boolean);
  };
  return { ok: visitar(grupo), traza };
}

/** Los campos que mira un grupo (para validar contra la entidad). */
export function camposDe(grupo: GrupoCondiciones | undefined): Condicion[] {
  if (!grupo) return [];
  const items = 'todas' in grupo ? grupo.todas : grupo.alguna;
  return items.flatMap((item) => (esGrupo(item) ? camposDe(item) : [item]));
}
