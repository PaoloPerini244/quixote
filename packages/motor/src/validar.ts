import { camposDe } from './condiciones.js';
import { duracionMs, MAX_ESPERA_DIAS } from './esperas.js';
import type { Catalogo, DefinicionRegla, Operador } from './tipos.js';

/** Tope técnico igual para todos los planes (decisión 0009). */
export const MAX_PASOS = 20;

const OPERADORES: readonly Operador[] = [
  'igual',
  'distinto',
  'mayor',
  'mayor_igual',
  'menor',
  'menor_igual',
  'contiene',
  'no_contiene',
  'en',
  'vacio',
  'no_vacio',
];

/** La entidad sobre la que corre una regla, según su disparador. */
export function entidadDe(def: DefinicionRegla, catalogo: Catalogo<never>): string | undefined {
  const d = def.disparador;
  if (d.tipo !== 'evento') return d.entidad;
  return catalogo.disparadores.find((x) => x.tipo === 'evento' && x.clave === d.evento)?.entidad;
}

/**
 * Revisa una regla contra el catálogo antes de guardarla: que el disparador y las acciones
 * existan, que los campos de las condiciones sean de la entidad y que respete los topes. Devuelve
 * los problemas en castellano, listos para mostrar; vacío si está bien.
 */
export function validarRegla(def: DefinicionRegla, catalogo: Catalogo<never>): string[] {
  const errores: string[] = [];
  const d = def.disparador;
  const disparador = catalogo.disparadores.find((x) =>
    d.tipo === 'evento'
      ? x.tipo === 'evento' && x.clave === d.evento
      : x.tipo === d.tipo && x.entidad === d.entidad,
  );
  if (!disparador) errores.push('El disparador no existe en el catálogo.');
  if (d.tipo === 'inactividad' && !(Number.isInteger(d.dias) && d.dias >= 1 && d.dias <= 365))
    errores.push('Los días sin movimiento van de 1 a 365.');

  const entidad = catalogo.entidades.find((e) => e.clave === entidadDe(def, catalogo));
  for (const c of [...camposDe(def.condiciones), ...camposDe(def.salida)]) {
    if (!OPERADORES.includes(c.op)) errores.push(`Operador desconocido: ${c.op}.`);
    if (entidad && !entidad.campos.some((f) => f.clave === c.campo))
      errores.push(`El campo «${c.campo}» no existe en ${entidad.etiqueta.toLowerCase()}.`);
  }

  if (def.pasos.length === 0) errores.push('La regla necesita al menos un paso.');
  if (def.pasos.length > MAX_PASOS) errores.push(`Una regla tiene hasta ${MAX_PASOS} pasos.`);
  def.pasos.forEach((paso, i) => {
    const n = i + 1;
    if (paso.tipo === 'esperar') {
      const ms = duracionMs(paso);
      if (ms <= 0) errores.push(`Paso ${n}: la espera tiene que durar algo.`);
      if (ms > MAX_ESPERA_DIAS * 86_400_000)
        errores.push(`Paso ${n}: las esperas son de hasta ${MAX_ESPERA_DIAS} días.`);
      return;
    }
    const accion = catalogo.acciones.find((a) => a.clave === paso.accion);
    if (!accion) {
      errores.push(`Paso ${n}: la acción «${paso.accion}» no existe.`);
      return;
    }
    if (accion.entidades?.length && entidad && !accion.entidades.includes(entidad.clave))
      errores.push(
        `Paso ${n}: «${accion.etiqueta}» no se puede usar con ${entidad.etiqueta.toLowerCase()}.`,
      );
    for (const campo of accion.params) {
      const v = paso.params[campo.clave];
      const falta = v === undefined || v === null || v === '';
      if (falta) {
        if (campo.requerido) errores.push(`Paso ${n}: falta «${campo.etiqueta}».`);
        continue;
      }
      if (campo.tipo === 'numero') {
        const num = Number(v);
        if (!Number.isFinite(num))
          errores.push(`Paso ${n}: «${campo.etiqueta}» tiene que ser un número.`);
        else if (
          (campo.min !== undefined && num < campo.min) ||
          (campo.max !== undefined && num > campo.max)
        )
          errores.push(
            `Paso ${n}: «${campo.etiqueta}» va de ${String(campo.min ?? '…')} a ${String(campo.max ?? '…')}.`,
          );
      } else if (campo.tipo === 'opcion' && !campo.opciones?.some((o) => o.valor === v)) {
        errores.push(`Paso ${n}: «${campo.etiqueta}» no es una opción válida.`);
      } else if (typeof v === 'string' && v.length > 2000) {
        errores.push(`Paso ${n}: «${campo.etiqueta}» es demasiado largo.`);
      }
    }
  });
  return errores;
}
