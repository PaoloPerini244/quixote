import { z } from 'zod';
import { MONEDAS, type Letra, type Moneda, type TipoComprobante } from './facturacion.js';
import { cuitSchema, sumarDias, textoOpcional } from './negocio.js';

// --- P4 · Cobranzas ---------------------------------------------------------------------------

/** Días entre la emisión y el vencimiento de una factura o nota de débito. */
export const DIAS_VENCIMIENTO = 30;
export const vencimiento = (fecha: string) => sumarDias(fecha, DIAS_VENCIMIENTO);

/** Días de `desde` a `hasta` (fechas `YYYY-MM-DD`); negativo si `hasta` es anterior. */
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 864e5);
}

const redondear = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const MEDIOS_COBRO = ['transferencia', 'efectivo', 'cheque', 'tarjeta', 'otro'] as const;
export type MedioCobro = (typeof MEDIOS_COBRO)[number];
export const MEDIO_COBRO_NOMBRE: Record<MedioCobro, string> = {
  transferencia: 'Transferencia',
  efectivo: 'Efectivo',
  cheque: 'Cheque',
  tarjeta: 'Tarjeta',
  otro: 'Otro',
};

/** Recordatorios escalonados (P4): días respecto del vencimiento. */
export const ETAPAS_RECORDATORIO = ['antes', 'vencimiento', 'atraso_7', 'atraso_15'] as const;
export type EtapaRecordatorio = (typeof ETAPAS_RECORDATORIO)[number];
export const DIAS_ETAPA: Record<EtapaRecordatorio, number> = {
  antes: -3,
  vencimiento: 0,
  atraso_7: 7,
  atraso_15: 15,
};
export const ETAPA_NOMBRE: Record<EtapaRecordatorio, string> = {
  antes: '3 días antes',
  vencimiento: 'Al vencer',
  atraso_7: '7 días de atraso',
  atraso_15: '15 días de atraso',
};

/**
 * La etapa que toca mandar hoy: la más avanzada que ya llegó y no se mandó. Si se saltearon
 * etapas (por ejemplo, la cuenta se creó con la factura ya vencida), no se mandan las viejas.
 */
export function etapaPendiente(
  diasAtraso: number,
  enviadas: readonly EtapaRecordatorio[],
): EtapaRecordatorio | null {
  const llegadas = ETAPAS_RECORDATORIO.filter((e) => diasAtraso >= DIAS_ETAPA[e]);
  const ultima = llegadas.at(-1);
  if (!ultima) return null;
  const yaMasAvanzada = enviadas.some(
    (e) => ETAPAS_RECORDATORIO.indexOf(e) >= ETAPAS_RECORDATORIO.indexOf(ultima),
  );
  return yaMasAvanzada ? null : ultima;
}

/** Antigüedad de la deuda (P4 › Cómo se mide). */
export const TRAMOS_DEUDA = ['a_vencer', '0-30', '31-60', '61-90', '90+'] as const;
export type TramoDeuda = (typeof TRAMOS_DEUDA)[number];
export const TRAMO_NOMBRE: Record<TramoDeuda, string> = {
  a_vencer: 'A vencer',
  '0-30': '1 a 30 días',
  '31-60': '31 a 60 días',
  '61-90': '61 a 90 días',
  '90+': 'Más de 90 días',
};

export function tramoDeuda(diasAtraso: number): TramoDeuda {
  if (diasAtraso <= 0) return 'a_vencer';
  if (diasAtraso <= 30) return '0-30';
  if (diasAtraso <= 60) return '31-60';
  if (diasAtraso <= 90) return '61-90';
  return '90+';
}

/** Suma por tramo de los comprobantes con saldo. */
export function antiguedad(
  pendientes: readonly { saldo: number; diasAtraso: number }[],
): Record<TramoDeuda, number> {
  const tramos = Object.fromEntries(TRAMOS_DEUDA.map((t) => [t, 0])) as Record<TramoDeuda, number>;
  for (const p of pendientes) tramos[tramoDeuda(p.diasAtraso)] += p.saldo;
  for (const t of TRAMOS_DEUDA) tramos[t] = redondear(tramos[t]);
  return tramos;
}

const fechaSchema = z.iso.date();
const montoSchema = z.number().min(0).max(999_999_999_999);

/** Pesos por dólar, con hasta 4 decimales. */
const tipoCambioSchema = z.number().min(1).max(1_000_000);

/** Los dólares que se saldan con estos pesos, al tipo de cambio pactado, y la cuenta inversa. */
export const aDolares = (pesos: number, tipoCambio: number) => redondear(pesos / tipoCambio);
export const aPesos = (dolares: number, tipoCambio: number) => redondear(dolares * tipoCambio);

export const imputacionSchema = z.object({
  comprobanteId: z.uuid(),
  importe: z.number().positive().max(999_999_999_999),
});

/**
 * Un cobro (recibo): lo recibido en dinero más las retenciones que hizo el cliente. Se imputa a
 * una o varias facturas; lo que no se imputa queda a cuenta (saldo a favor del cliente). Todos los
 * importes van en la moneda del recibo: si pagó en pesos una factura en dólares, el tipo de cambio
 * dice cuántos dólares se saldan.
 */
export const cobroSchema = z
  .object({
    clienteId: z.uuid(),
    fecha: fechaSchema,
    medio: z.enum(MEDIOS_COBRO),
    referencia: textoOpcional(120),
    moneda: z.enum(MONEDAS).default('ARS'),
    tipoCambio: tipoCambioSchema.nullish(),
    importe: montoSchema,
    retenciones: montoSchema.default(0),
    imputaciones: z.array(imputacionSchema).max(50).default([]),
  })
  .refine((c) => c.importe + c.retenciones > 0, {
    error: 'El cobro tiene que tener un importe.',
    path: ['importe'],
  })
  .refine(
    (c) =>
      redondear(c.imputaciones.reduce((s, i) => s + i.importe, 0)) <=
      redondear(c.importe + c.retenciones),
    { error: 'Lo imputado supera lo cobrado.', path: ['imputaciones'] },
  )
  .refine(
    (c) => new Set(c.imputaciones.map((i) => i.comprobanteId)).size === c.imputaciones.length,
    {
      error: 'Un comprobante se imputa una sola vez por recibo.',
      path: ['imputaciones'],
    },
  );
export type CobroInput = z.input<typeof cobroSchema>;

/** Factura o nota de débito emitida con lo que falta cobrar. */
export interface ComprobanteConSaldo {
  id: string;
  tipo: TipoComprobante;
  letra: Letra;
  puntoVenta: number;
  numero: number;
  fecha: string;
  vencimiento: string;
  moneda: Moneda;
  total: number;
  saldo: number;
  diasAtraso: number;
  recordatorios: { etapa: EtapaRecordatorio; enviadoEl: string }[];
}

export interface DeudaCliente {
  cliente: { id: string; nombre: string };
  saldo: number;
  vencido: number;
  /** Lo que se debe en dólares: no se suma con los pesos. */
  saldoUsd: number;
  aCuenta: number;
  aCuentaUsd: number;
  tramos: Record<TramoDeuda, number>;
  /** Días promedio entre la emisión y el cobro de lo ya cobrado (null si no hay cobros). */
  diasPromedioCobro: number | null;
}

export interface ResumenCobranzas {
  clientes: DeudaCliente[];
  tramos: Record<TramoDeuda, number>;
  saldo: number;
  vencido: number;
  /** Lo que se debe en dólares: no se suma con los pesos. */
  saldoUsd: number;
  facturado: number;
  diasPromedioCobro: number | null;
}

export interface MovimientoCuenta {
  id: string;
  fecha: string;
  tipo: TipoComprobante | 'recibo';
  descripcion: string;
  debe: number;
  haber: number;
  saldo: number;
}

export interface CuentaCorriente {
  cliente: { id: string; nombre: string };
  /** En pesos; los de las facturas en dólares van aparte, con su propio saldo. */
  movimientos: MovimientoCuenta[];
  movimientosUsd: MovimientoCuenta[];
  pendientes: ComprobanteConSaldo[];
  saldo: number;
  saldoUsd: number;
  aCuenta: number;
  aCuentaUsd: number;
}

/** Ordena los movimientos por fecha y les calcula el saldo acumulado (debe − haber). */
export function conSaldo(movs: readonly Omit<MovimientoCuenta, 'saldo'>[]): MovimientoCuenta[] {
  let saldo = 0;
  return [...movs]
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || b.debe - a.debe)
    .map((m) => {
      saldo = redondear(saldo + m.debe - m.haber);
      return { ...m, saldo };
    });
}

export interface Cobro {
  id: string;
  numero: number;
  cliente: { id: string; nombre: string };
  fecha: string;
  medio: MedioCobro;
  referencia: string | null;
  moneda: Moneda;
  /** Pesos por dólar, si pagó en pesos facturas en dólares. */
  tipoCambio: number | null;
  importe: number;
  retenciones: number;
  imputado: number;
  anulado: boolean;
  imputaciones: { comprobanteId: string; comprobante: string; moneda: Moneda; importe: number }[];
}

export const numeroRecibo = (n: number) => `R-${String(n).padStart(8, '0')}`;

// --- P5 · Gastos y reintegros -----------------------------------------------------------------

export const CATEGORIAS_GASTO = [
  'software',
  'viajes',
  'comidas',
  'equipamiento',
  'servicios',
  'oficina',
  'otros',
] as const;
export type CategoriaGasto = (typeof CATEGORIAS_GASTO)[number];
export const CATEGORIA_GASTO_NOMBRE: Record<CategoriaGasto, string> = {
  software: 'Software y suscripciones',
  viajes: 'Viajes y traslados',
  comidas: 'Comidas',
  equipamiento: 'Equipamiento',
  servicios: 'Servicios profesionales',
  oficina: 'Oficina',
  otros: 'Otros',
};

export const ESTADOS_GASTO = ['pendiente', 'aprobado', 'rechazado'] as const;
export type EstadoGasto = (typeof ESTADOS_GASTO)[number];
export const ESTADOS_REINTEGRO = ['no_corresponde', 'pendiente', 'reintegrado'] as const;
export type EstadoReintegro = (typeof ESTADOS_REINTEGRO)[number];
export const PAGADO_POR = ['empresa', 'empleado'] as const;
export type PagadoPor = (typeof PAGADO_POR)[number];

/** Cómo se le cobra al cliente un gasto re-facturado. */
export const REFACTURAR_COMO = ['servicio', 'cuenta_cliente'] as const;
export type RefacturarComo = (typeof REFACTURAR_COMO)[number];
export const REFACTURAR_COMO_NOMBRE: Record<RefacturarComo, string> = {
  servicio: 'Parte del servicio (con IVA)',
  cuenta_cliente: 'Pagado por cuenta del cliente (sin IVA)',
};

/**
 * El renglón de la factura: como parte del servicio va el neto con el 21 %; pagado por cuenta del
 * cliente se devuelve justo lo que se pagó (con el IVA de esa compra adentro), sin sumar otro.
 */
export function renglonGasto(g: { neto: number; iva: number; como: RefacturarComo }) {
  return g.como === 'cuenta_cliente'
    ? { precioUnitario: redondear(g.neto + g.iva), alicuotaIva: 0 }
    : { precioUnitario: g.neto, alicuotaIva: 21 };
}

/** Comprobantes de gastos: foto o PDF de hasta 5 MB. */
export const ARCHIVO_MAX_BYTES = 5 * 1024 * 1024;
export const TIPOS_ARCHIVO = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;

export const gastoSchema = z
  .object({
    fecha: fechaSchema,
    proveedor: z.string().trim().min(2).max(120),
    cuit: cuitSchema,
    descripcion: z.string().trim().min(2).max(300),
    categoria: z.enum(CATEGORIAS_GASTO),
    moneda: z.enum(MONEDAS).default('ARS'),
    neto: montoSchema,
    iva: montoSchema.default(0),
    proyectoId: z.uuid().nullish(),
    refacturable: z.boolean().default(false),
    refacturarComo: z.enum(REFACTURAR_COMO).default('servicio'),
    pagadoPor: z.enum(PAGADO_POR).default('empresa'),
    archivoId: z.uuid().nullish(),
  })
  .refine((g) => g.neto + g.iva > 0, {
    error: 'El gasto tiene que tener un monto.',
    path: ['neto'],
  })
  .refine((g) => !g.refacturable || !!g.proyectoId, {
    error: 'Para re-facturarlo, asignalo a un proyecto.',
    path: ['proyectoId'],
  });
export type GastoInput = z.input<typeof gastoSchema>;

export const revisionGastoSchema = z
  .object({ aprobar: z.boolean(), motivo: textoOpcional(300) })
  .refine((r) => r.aprobar || !!r.motivo, {
    error: 'Contá por qué lo rechazás.',
    path: ['motivo'],
  });

export interface Gasto {
  id: string;
  fecha: string;
  proveedor: string;
  cuit: string | null;
  descripcion: string;
  categoria: CategoriaGasto;
  moneda: Moneda;
  neto: number;
  iva: number;
  total: number;
  proyecto: { id: string; nombre: string } | null;
  refacturable: boolean;
  refacturarComo: RefacturarComo;
  facturadoEn: string | null;
  pagadoPor: PagadoPor;
  usuario: { id: string; nombre: string };
  estado: EstadoGasto;
  motivoRechazo: string | null;
  reintegro: EstadoReintegro;
  reintegradoEl: string | null;
  archivo: { id: string; nombre: string } | null;
  /** Otro gasto con el mismo proveedor, fecha y total (posible duplicado). */
  posibleDuplicado: boolean;
}
