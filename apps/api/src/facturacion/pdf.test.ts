import type { ComprobanteDetalle } from '@quixote/shared';
import { describe, expect, it } from 'vitest';
import { generarPdf, nombrePdf } from './pdf.js';

const base: ComprobanteDetalle = {
  id: '018f2f9e-0000-7000-8000-000000000001',
  tipo: 'factura',
  letra: 'B',
  puntoVenta: 1,
  numero: 23,
  estado: 'emitido',
  cliente: { id: '018f2f9e-0000-7000-8000-000000000002', nombre: 'Juan Pérez' },
  proyecto: null,
  fecha: '2026-12-24',
  moneda: 'ARS',
  total: 121,
  enviadoEl: null,
  talonarioId: '018f2f9e-0000-7000-8000-000000000003',
  emisor: {
    nombre: 'Estudio Ñandú SRL',
    cuit: '30712345671',
    domicilio: 'Av. Corrientes 1234',
    condicionIva: 'responsable_inscripto',
  },
  receptor: { nombre: 'Juan Pérez', cuit: null, domicilio: null, condicionIva: 'consumidor_final' },
  items: [
    {
      descripcion: 'Diseño',
      cantidad: 1,
      precioUnitario: 100,
      alicuotaIva: 21,
      neto: 100,
      iva: 21,
    },
  ],
  neto: 100,
  iva: 21,
  observaciones: 'Gracias por su compra.',
  asociado: null,
  notas: [],
  enviadoA: null,
  horas: 0,
  hitos: 0,
};

describe('PDF del comprobante', () => {
  it('genera un PDF con el nombre del tipo, la letra y el número', async () => {
    const pdf = await generarPdf(base);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
    expect(nombrePdf(base)).toBe('factura-B-0001-00000023.pdf');
  });

  it('también arma el de un borrador y el de una nota de crédito A', async () => {
    const nota = {
      ...base,
      tipo: 'nota_credito' as const,
      letra: 'A' as const,
      numero: null,
      estado: 'borrador' as const,
    };
    expect((await generarPdf(nota)).subarray(0, 5).toString()).toBe('%PDF-');
    expect(nombrePdf(nota)).toBe('nota-credito-A-0001-borrador.pdf');
  });
});
