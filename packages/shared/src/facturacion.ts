import { z } from 'zod';
import type { CondicionIvaCliente, CondicionIvaEmpresa } from './negocio.js';

// --- P3 · Facturación con comprobantes de demostración (decisión 0019: sin ARCA) -------------

export const TIPOS_COMPROBANTE = ['factura', 'nota_credito', 'nota_debito'] as const;
export type TipoComprobante = (typeof TIPOS_COMPROBANTE)[number];
export const TIPO_COMPROBANTE_NOMBRE: Record<TipoComprobante, string> = {
  factura: 'Factura',
  nota_credito: 'Nota de crédito',
  nota_debito: 'Nota de débito',
};

export const LETRAS = ['A', 'B', 'C', 'E'] as const;
export type Letra = (typeof LETRAS)[number];

export const MONEDAS = ['ARS', 'USD'] as const;
export type Moneda = (typeof MONEDAS)[number];

/** Alícuotas de IVA de la Argentina; en C y E el IVA no se discrimina (va 0). */
export const ALICUOTAS_IVA = [0, 10.5, 21, 27] as const;
export type AlicuotaIva = (typeof ALICUOTAS_IVA)[number];

/**
 * Letra del comprobante según quién emite y a quién: el monotributista emite C; el responsable
 * inscripto, A a otro inscripto o monotributista y B al resto. Al exterior, E (exportación).
 */
export function letraPara(emisor: CondicionIvaEmpresa, cliente: CondicionIvaCliente): Letra {
  if (cliente === 'exterior') return 'E';
  if (emisor === 'monotributo') return 'C';
  return cliente === 'responsable_inscripto' || cliente === 'monotributo' ? 'A' : 'B';
}

/** true si la letra discrimina IVA por ítem (A y B); en C y E la alícuota es 0. */
export const llevaIva = (letra: Letra) => letra === 'A' || letra === 'B';

const redondear = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface ItemCalculado {
  neto: number;
  iva: number;
}

/** Neto e IVA de un ítem, redondeados al centavo (cada ítem por separado, como en el PDF). */
export function calcularItem(
  item: { cantidad: number; precioUnitario: number; alicuotaIva: number },
  letra: Letra,
): ItemCalculado {
  const neto = redondear(item.cantidad * item.precioUnitario);
  const alicuota = llevaIva(letra) ? item.alicuotaIva : 0;
  return { neto, iva: redondear((neto * alicuota) / 100) };
}

export function calcularTotales(
  items: { cantidad: number; precioUnitario: number; alicuotaIva: number }[],
  letra: Letra,
): { neto: number; iva: number; total: number } {
  let neto = 0;
  let iva = 0;
  for (const item of items) {
    const c = calcularItem(item, letra);
    neto += c.neto;
    iva += c.iva;
  }
  return { neto: redondear(neto), iva: redondear(iva), total: redondear(neto + iva) };
}

/** Número con punto de venta, como se imprime: `0001-00000023`. */
export function numeroComprobante(puntoVenta: number, numero: number | null): string {
  const pv = String(puntoVenta).padStart(4, '0');
  return numero === null ? `${pv}-borrador` : `${pv}-${String(numero).padStart(8, '0')}`;
}

/** Horas en decimal con dos posiciones (cantidad del ítem de horas). */
export const minutosAHoras = (minutos: number) => redondear(minutos / 60);

export const talonarioSchema = z.object({
  puntoVenta: z.number().int().min(1).max(99999),
  descripcion: z.string().trim().min(2).max(80),
  activo: z.boolean().default(true),
});
export type TalonarioInput = z.input<typeof talonarioSchema>;

export interface Talonario {
  id: string;
  puntoVenta: number;
  descripcion: string;
  activo: boolean;
  emitidos: number;
}

export const itemComprobanteSchema = z.object({
  descripcion: z.string().trim().min(2).max(200),
  cantidad: z.number().positive().max(1_000_000),
  precioUnitario: z.number().min(0).max(1_000_000_000),
  alicuotaIva: z
    .number()
    .refine((v) => (ALICUOTAS_IVA as readonly number[]).includes(v), 'Alícuota inválida.')
    .default(21),
});
export type ItemComprobanteInput = z.input<typeof itemComprobanteSchema>;

const observaciones = z
  .string()
  .trim()
  .max(500)
  .transform((v) => (v === '' ? undefined : v))
  .optional();

/** Borrador de factura armado a mano (o editado después). */
export const comprobanteSchema = z.object({
  clienteId: z.uuid(),
  talonarioId: z.uuid(),
  moneda: z.enum(MONEDAS).default('ARS'),
  observaciones,
  items: z.array(itemComprobanteSchema).min(1).max(50),
});
export type ComprobanteInput = z.input<typeof comprobanteSchema>;

/** Borrador desde lo facturable de un proyecto: horas aprobadas e hitos cumplidos. */
export const facturarProyectoSchema = z.object({
  proyectoId: z.uuid(),
  talonarioId: z.uuid(),
  horaIds: z.array(z.uuid()).max(2000).default([]),
  hitoIds: z.array(z.uuid()).max(100).default([]),
});
export type FacturarProyectoInput = z.input<typeof facturarProyectoSchema>;

/** Nota de crédito o débito asociada a una factura emitida (nunca se borra una factura). */
export const notaSchema = z.object({
  tipo: z.enum(['nota_credito', 'nota_debito']),
  observaciones,
  items: z.array(itemComprobanteSchema).min(1).max(50),
});
export type NotaInput = z.input<typeof notaSchema>;

export const ESTADOS_COMPROBANTE = ['borrador', 'emitido'] as const;
export type EstadoComprobante = (typeof ESTADOS_COMPROBANTE)[number];

export interface ComprobanteResumen {
  id: string;
  tipo: TipoComprobante;
  letra: Letra;
  puntoVenta: number;
  numero: number | null;
  estado: EstadoComprobante;
  cliente: { id: string; nombre: string };
  proyecto: { id: string; nombre: string } | null;
  fecha: string | null;
  moneda: Moneda;
  total: number;
  enviadoEl: string | null;
}

export interface ItemComprobante {
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  alicuotaIva: number;
  neto: number;
  iva: number;
}

/** Datos de una parte tal como quedaron al emitir (después no cambian aunque cambie el cliente). */
export interface ParteComprobante {
  nombre: string;
  cuit: string | null;
  domicilio: string | null;
  condicionIva: string;
}

export interface ComprobanteDetalle extends ComprobanteResumen {
  talonarioId: string;
  emisor: ParteComprobante | null;
  receptor: ParteComprobante | null;
  items: ItemComprobante[];
  neto: number;
  iva: number;
  observaciones: string | null;
  asociado: { id: string; tipo: TipoComprobante; letra: Letra; numero: string } | null;
  notas: {
    id: string;
    tipo: TipoComprobante;
    numero: string;
    estado: EstadoComprobante;
    total: number;
  }[];
  enviadoA: string | null;
  horas: number;
  hitos: number;
}

/** Lo que un proyecto tiene para facturar. */
export interface Facturable {
  proyecto: { id: string; nombre: string; tipoFacturacion: string };
  cliente: { id: string; nombre: string };
  horas: {
    id: string;
    fecha: string;
    minutos: number;
    descripcion: string;
    usuario: string;
    tarifaHora: number;
  }[];
  hitos: { id: string; nombre: string; monto: number; fecha: string | null }[];
  /** Gastos aprobados y re-facturables (P5): pasan solos al borrador del proyecto. `neto`: lo que se factura, antes del IVA. */
  gastos: { id: string; fecha: string; proveedor: string; descripcion: string; neto: number }[];
  monto: number;
}

/** Leyenda de todos los comprobantes de Quixote (proyecto de portafolio, sin validez fiscal). */
export const LEYENDA_DEMO =
  'Comprobante de demostración generado por Quixote. Sin validez fiscal: no está autorizado por ARCA.';
