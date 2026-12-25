import { describe, expect, it } from 'vitest';
import {
  aDolares,
  antiguedad,
  aPesos,
  cobroSchema,
  conSaldo,
  diasEntre,
  etapaPendiente,
  gastoSchema,
  renglonGasto,
  revisionGastoSchema,
  tramoDeuda,
  vencimiento,
} from './cobranzas.js';

const uuid = '0b9d6a0e-8f7c-4a43-9a43-5d1f0d2a1b11';

describe('vencimiento y días', () => {
  it('vence a los 30 días y cuenta días entre fechas', () => {
    expect(vencimiento('2026-01-15')).toBe('2026-02-14');
    expect(diasEntre('2026-02-14', '2026-02-21')).toBe(7);
    expect(diasEntre('2026-02-21', '2026-02-14')).toBe(-7);
  });
});

describe('etapaPendiente', () => {
  it('manda la etapa que llegó y no repite', () => {
    expect(etapaPendiente(-5, [])).toBeNull();
    expect(etapaPendiente(-3, [])).toBe('antes');
    expect(etapaPendiente(0, ['antes'])).toBe('vencimiento');
    expect(etapaPendiente(3, ['antes', 'vencimiento'])).toBeNull();
    expect(etapaPendiente(16, ['vencimiento'])).toBe('atraso_15');
  });
  it('no manda etapas viejas si ya salió una más avanzada', () => {
    expect(etapaPendiente(10, ['atraso_7'])).toBeNull();
    expect(etapaPendiente(40, [])).toBe('atraso_15');
  });
});

describe('antigüedad de la deuda', () => {
  it('reparte por tramo', () => {
    expect(tramoDeuda(0)).toBe('a_vencer');
    expect(tramoDeuda(31)).toBe('31-60');
    expect(tramoDeuda(120)).toBe('90+');
    expect(
      antiguedad([
        { saldo: 100.1, diasAtraso: -2 },
        { saldo: 50.2, diasAtraso: 10 },
        { saldo: 0.1, diasAtraso: 20 },
        { saldo: 30, diasAtraso: 95 },
      ]),
    ).toEqual({ a_vencer: 100.1, '0-30': 50.3, '31-60': 0, '61-90': 0, '90+': 30 });
  });
});

describe('cuenta corriente', () => {
  it('acumula debe menos haber en orden de fecha', () => {
    const movs = conSaldo([
      { id: 'r', fecha: '2026-02-01', tipo: 'recibo', descripcion: 'R', debe: 0, haber: 60 },
      { id: 'f', fecha: '2026-01-01', tipo: 'factura', descripcion: 'F', debe: 100, haber: 0 },
    ]);
    expect(movs.map((m) => m.saldo)).toEqual([100, 40]);
  });
});

describe('cobroSchema', () => {
  const base = { clienteId: uuid, fecha: '2026-02-01', medio: 'transferencia' } as const;
  it('acepta un cobro parcial con retenciones imputado a una factura', () => {
    const c = cobroSchema.parse({
      ...base,
      importe: 90,
      retenciones: 10,
      imputaciones: [{ comprobanteId: uuid, importe: 100 }],
    });
    expect(c.retenciones).toBe(10);
  });
  it('no deja imputar más de lo cobrado ni repetir comprobante', () => {
    expect(
      cobroSchema.safeParse({
        ...base,
        importe: 50,
        imputaciones: [{ comprobanteId: uuid, importe: 60 }],
      }).success,
    ).toBe(false);
    expect(
      cobroSchema.safeParse({
        ...base,
        importe: 50,
        imputaciones: [
          { comprobanteId: uuid, importe: 10 },
          { comprobanteId: uuid, importe: 10 },
        ],
      }).success,
    ).toBe(false);
    expect(cobroSchema.safeParse({ ...base, importe: 0 }).success).toBe(false);
  });
});

describe('cobrar en pesos una factura en dólares', () => {
  it('pagar en pesos todo el saldo lo salda justo, sin centavos sueltos', () => {
    for (const [saldo, tc] of [
      [1210, 1450.5],
      [68.97, 1450.55],
      [0.01, 1],
      [33333.33, 987.6543],
    ] as const) {
      expect(aDolares(aPesos(saldo, tc), tc)).toBe(saldo);
    }
    expect(aDolares(100_000, 1450)).toBe(68.97);
  });
});

describe('gasto re-facturado', () => {
  it('como servicio va el neto con 21 %; por cuenta del cliente, lo pagado sin IVA', () => {
    const g = { neto: 1000, iva: 210 };
    expect(renglonGasto({ ...g, como: 'servicio' })).toEqual({
      precioUnitario: 1000,
      alicuotaIva: 21,
    });
    expect(renglonGasto({ ...g, como: 'cuenta_cliente' })).toEqual({
      precioUnitario: 1210,
      alicuotaIva: 0,
    });
  });
});

describe('gastoSchema', () => {
  const base = {
    fecha: '2026-02-01',
    proveedor: 'Librería Sur',
    descripcion: 'Resmas',
    categoria: 'oficina',
    neto: 1000,
    iva: 210,
  } as const;
  it('limpia el CUIT y exige proyecto para re-facturar', () => {
    expect(gastoSchema.parse({ ...base, cuit: '30-71234567-1' }).cuit).toBe('30712345671');
    expect(gastoSchema.safeParse({ ...base, refacturable: true }).success).toBe(false);
    expect(gastoSchema.safeParse({ ...base, refacturable: true, proyectoId: uuid }).success).toBe(
      true,
    );
  });
  it('el rechazo lleva motivo', () => {
    expect(revisionGastoSchema.safeParse({ aprobar: false }).success).toBe(false);
    expect(revisionGastoSchema.safeParse({ aprobar: true }).success).toBe(true);
  });
});
