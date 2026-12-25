import { describe, expect, it } from 'vitest';
import {
  clienteSchema,
  consumo,
  cuitValido,
  formatoHoras,
  inicioSemana,
  leerCsvClientes,
  letrasPara,
  proyectoSchema,
} from './negocio.js';

describe('puesta en marcha', () => {
  it('elige las letras según la condición frente al IVA', () => {
    expect(letrasPara('monotributo')).toEqual(['C']);
    expect(letrasPara('responsable_inscripto')).toEqual(['A', 'B']);
  });

  it('valida el dígito verificador del CUIT', () => {
    expect(cuitValido('20-12345678-6')).toBe(true);
    expect(cuitValido('30712345671')).toBe(true);
    expect(cuitValido('20123456787')).toBe(false);
    expect(cuitValido('2012345678')).toBe(false);
  });
});

describe('clientes', () => {
  it('normaliza el CUIT y deja vacíos como undefined', () => {
    const c = clienteSchema.parse({ nombre: 'Acme SA', cuit: '30-71234567-1', email: '' });
    expect(c).toMatchObject({
      cuit: '30712345671',
      email: undefined,
      condicionIva: 'consumidor_final',
    });
    expect(clienteSchema.safeParse({ nombre: 'Acme', cuit: '30712345672' }).success).toBe(false);
    expect(clienteSchema.parse({ nombre: 'Acme', email: ' ana@acme.com ' }).email).toBe(
      'ana@acme.com',
    );
  });

  it('lee un CSV con punto y coma, comillas y errores por línea', () => {
    const csv = [
      'Razón social;CUIT;Mail;Condición IVA',
      '"Estudio ""Norte""; SRL";30-71234567-1;norte@ejemplo.com;Responsable inscripto',
      'X;;;',
      '',
      'Café Sur;;;monotributo',
    ].join('\n');
    const { validos, errores } = leerCsvClientes(csv);
    expect(validos.map((v) => v.nombre)).toEqual(['Estudio "Norte"; SRL', 'Café Sur']);
    expect(validos[0]?.condicionIva).toBe('responsable_inscripto');
    expect(errores).toEqual([{ linea: 3, mensaje: expect.any(String) as string }]);
  });

  it('pide la columna nombre', () => {
    expect(leerCsvClientes('cuit,mail\n1,2').errores[0]?.linea).toBe(1);
  });
});

describe('proyectos y horas', () => {
  it('no acepta un fin anterior al inicio', () => {
    const base = { clienteId: crypto.randomUUID(), nombre: 'Web', tipoFacturacion: 'horas' };
    expect(
      proyectoSchema.safeParse({ ...base, fechaInicio: '2026-02-01', fechaFin: '2026-01-01' })
        .success,
    ).toBe(false);
    expect(
      proyectoSchema.safeParse({ ...base, fechaInicio: '2026-01-01', fechaFin: '2026-02-01' })
        .success,
    ).toBe(true);
  });

  it('calcula el consumo del presupuesto', () => {
    expect(consumo(40, 50)).toBe(0.8);
    expect(consumo(10, null)).toBeNull();
  });

  it('ubica el lunes de la semana y formatea minutos', () => {
    expect(inicioSemana('2026-12-23')).toBe('2026-12-21');
    expect(inicioSemana('2026-12-27')).toBe('2026-12-21');
    expect(inicioSemana('2026-12-21')).toBe('2026-12-21');
    expect(formatoHoras(90)).toBe('1:30');
  });
});
