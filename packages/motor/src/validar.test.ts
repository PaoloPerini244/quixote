import { describe, expect, it } from 'vitest';
import type { Catalogo, DefinicionRegla } from './tipos.js';
import { entidadDe, MAX_PASOS, validarRegla } from './validar.js';

const catalogo: Catalogo<never> = {
  entidades: [
    {
      clave: 'oportunidad',
      etiqueta: 'Oportunidad',
      campos: [
        { clave: 'monto', etiqueta: 'Monto', tipo: 'numero' },
        { clave: 'etapa', etiqueta: 'Etapa', tipo: 'texto' },
      ],
    },
  ],
  disparadores: [
    {
      clave: 'oportunidad.etapa',
      etiqueta: 'Cambió de etapa',
      tipo: 'evento',
      entidad: 'oportunidad',
    },
    {
      clave: 'oportunidad',
      etiqueta: 'Sin movimiento',
      tipo: 'inactividad',
      entidad: 'oportunidad',
    },
  ],
  acciones: [
    {
      clave: 'tarea.crear',
      etiqueta: 'Crear tarea',
      params: [
        { clave: 'titulo', etiqueta: 'Título', tipo: 'texto', requerido: true },
        { clave: 'vence', etiqueta: 'Vence en días', tipo: 'numero', min: 0, max: 90 },
      ],
      describir: () => '',
      correr: () => Promise.resolve({ resumen: '' }),
    },
  ],
};

const valida: DefinicionRegla = {
  disparador: { tipo: 'inactividad', entidad: 'oportunidad', dias: 7 },
  condiciones: { todas: [{ campo: 'monto', op: 'mayor', valor: 0 }] },
  pasos: [{ tipo: 'accion', accion: 'tarea.crear', params: { titulo: 'Retomar', vence: 1 } }],
};

describe('validarRegla', () => {
  it('acepta una regla bien armada y sabe su entidad', () => {
    expect(validarRegla(valida, catalogo)).toEqual([]);
    expect(
      entidadDe(
        { ...valida, disparador: { tipo: 'evento', evento: 'oportunidad.etapa' } },
        catalogo,
      ),
    ).toBe('oportunidad');
  });

  it('marca disparador, campo, acción y parámetros que no existen o no cumplen', () => {
    const errores = validarRegla(
      {
        disparador: { tipo: 'evento', evento: 'factura.vencida' },
        condiciones: { todas: [{ campo: 'color', op: 'igual', valor: 'rojo' }] },
        pasos: [
          { tipo: 'accion', accion: 'tarea.crear', params: { vence: 200 } },
          { tipo: 'accion', accion: 'mail.enviar', params: {} },
        ],
      },
      catalogo,
    );
    expect(errores).toEqual([
      'El disparador no existe en el catálogo.',
      'Paso 1: falta «Título».',
      'Paso 1: «Vence en días» va de 0 a 90.',
      'Paso 2: la acción «mail.enviar» no existe.',
    ]);
  });

  it('respeta los topes: 20 pasos y esperas de hasta 90 días', () => {
    const pasos = Array.from({ length: MAX_PASOS + 1 }, () => ({
      tipo: 'esperar' as const,
      dias: 91,
    }));
    const errores = validarRegla({ ...valida, pasos }, catalogo);
    expect(errores).toContain('Una regla tiene hasta 20 pasos.');
    expect(errores).toContain('Paso 1: las esperas son de hasta 90 días.');
  });

  it('el campo de una condición tiene que ser de la entidad', () => {
    const errores = validarRegla(
      { ...valida, condiciones: { todas: [{ campo: 'color', op: 'igual', valor: 'x' }] } },
      catalogo,
    );
    expect(errores).toEqual(['El campo «color» no existe en oportunidad.']);
  });
});
