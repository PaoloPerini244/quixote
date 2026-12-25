import { describe, expect, it } from 'vitest';
import { evaluar, leerCampo } from './condiciones.js';

const oportunidad = {
  monto: 650000,
  etapa: 'Negociación',
  contacto: { etiquetas: ['VIP', 'Mayorista'], email: null },
  cierre: '2026-12-31',
};

describe('condiciones', () => {
  it('lee campos anidados y devuelve undefined si falta un tramo', () => {
    expect(leerCampo(oportunidad, 'contacto.etiquetas')).toEqual(['VIP', 'Mayorista']);
    expect(leerCampo(oportunidad, 'contacto.empresa.nombre')).toBeUndefined();
  });

  it('combina Y y O y deja la traza de cada condición con su valor', () => {
    const r = evaluar(
      {
        todas: [
          { campo: 'monto', op: 'mayor', valor: 500000 },
          {
            alguna: [
              { campo: 'etapa', op: 'igual', valor: 'negociación' },
              { campo: 'contacto.etiquetas', op: 'contiene', valor: 'nada' },
            ],
          },
        ],
      },
      oportunidad,
    );
    expect(r.ok).toBe(true);
    expect(r.traza).toHaveLength(3);
    expect(r.traza[0]).toMatchObject({ campo: 'monto', actual: 650000, ok: true });
    expect(r.traza[2]?.ok).toBe(false);
  });

  it('compara números escritos como texto, fechas, listas y vacíos', () => {
    const casos: Array<[Parameters<typeof evaluar>[0], boolean]> = [
      [{ todas: [{ campo: 'monto', op: 'menor_igual', valor: '650000' }] }, true],
      [{ todas: [{ campo: 'cierre', op: 'mayor', valor: '2026-12-01' }] }, true],
      [{ todas: [{ campo: 'contacto.etiquetas', op: 'contiene', valor: 'vip' }] }, true],
      [{ todas: [{ campo: 'contacto.etiquetas', op: 'no_contiene', valor: 'VIP' }] }, false],
      [{ todas: [{ campo: 'etapa', op: 'en', valor: ['Ganada', 'Negociación'] }] }, true],
      [{ todas: [{ campo: 'contacto.email', op: 'vacio' }] }, true],
      [{ todas: [{ campo: 'contacto.email', op: 'mayor', valor: 3 }] }, false],
      [{ todas: [{ campo: 'etapa', op: 'distinto', valor: 'Ganada' }] }, true],
    ];
    for (const [grupo, esperado] of casos) expect(evaluar(grupo, oportunidad).ok).toBe(esperado);
  });

  it('sin condiciones, la regla coincide siempre', () => {
    expect(evaluar(undefined, {}).ok).toBe(true);
    expect(evaluar({ todas: [] }, {}).ok).toBe(true);
  });
});
