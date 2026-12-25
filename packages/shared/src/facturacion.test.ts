import { describe, expect, it } from 'vitest';
import {
  calcularTotales,
  comprobanteSchema,
  facturarProyectoSchema,
  letraPara,
  minutosAHoras,
  numeroComprobante,
} from './facturacion.js';

describe('letraPara', () => {
  it('el monotributista emite C y al exterior siempre E', () => {
    expect(letraPara('monotributo', 'responsable_inscripto')).toBe('C');
    expect(letraPara('monotributo', 'consumidor_final')).toBe('C');
    expect(letraPara('monotributo', 'exterior')).toBe('E');
    expect(letraPara('responsable_inscripto', 'exterior')).toBe('E');
  });

  it('el responsable inscripto emite A a inscriptos y monotributistas, B al resto', () => {
    expect(letraPara('responsable_inscripto', 'responsable_inscripto')).toBe('A');
    expect(letraPara('responsable_inscripto', 'monotributo')).toBe('A');
    expect(letraPara('responsable_inscripto', 'exento')).toBe('B');
    expect(letraPara('responsable_inscripto', 'consumidor_final')).toBe('B');
  });
});

describe('calcularTotales', () => {
  const items = [
    { cantidad: 12.5, precioUnitario: 15000, alicuotaIva: 21 },
    { cantidad: 1, precioUnitario: 1000.1, alicuotaIva: 10.5 },
  ];

  it('discrimina IVA por ítem en A y B, redondeado al centavo', () => {
    expect(calcularTotales(items, 'A')).toEqual({
      neto: 188500.1,
      iva: 39480.01,
      total: 227980.11,
    });
    expect(calcularTotales(items, 'B').iva).toBe(39480.01);
  });

  it('en C y E no lleva IVA', () => {
    expect(calcularTotales(items, 'C')).toEqual({ neto: 188500.1, iva: 0, total: 188500.1 });
    expect(calcularTotales(items, 'E').iva).toBe(0);
  });
});

describe('formato y esquemas', () => {
  it('numera con punto de venta y ocho dígitos', () => {
    expect(numeroComprobante(1, 23)).toBe('0001-00000023');
    expect(numeroComprobante(12, null)).toBe('0012-borrador');
    expect(minutosAHoras(90)).toBe(1.5);
    expect(minutosAHoras(50)).toBe(0.83);
  });

  it('rechaza alícuotas inexistentes y un borrador sin ítems', () => {
    const base = {
      clienteId: '018f2f9e-0000-7000-8000-000000000001',
      talonarioId: '018f2f9e-0000-7000-8000-000000000002',
    };
    const item = { descripcion: 'Desarrollo', cantidad: 1, precioUnitario: 100 };
    expect(comprobanteSchema.safeParse({ ...base, items: [] }).success).toBe(false);
    expect(
      comprobanteSchema.safeParse({ ...base, items: [{ ...item, alicuotaIva: 19 }] }).success,
    ).toBe(false);
    expect(comprobanteSchema.parse({ ...base, items: [item] }).items[0]?.alicuotaIva).toBe(21);
  });

  it('para facturar un proyecto alcanza con el proyecto y el talonario (los gastos van solos)', () => {
    const base = {
      proyectoId: '018f2f9e-0000-7000-8000-000000000001',
      talonarioId: '018f2f9e-0000-7000-8000-000000000002',
    };
    expect(facturarProyectoSchema.safeParse(base).success).toBe(true);
    expect(facturarProyectoSchema.safeParse({ ...base, hitoIds: [base.proyectoId] }).success).toBe(
      true,
    );
  });
});
