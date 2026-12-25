import type { SugerenciaMovimiento } from './reglas.js';
import { z } from 'zod';
import { CATEGORIAS_GASTO, diasEntre } from './cobranzas.js';
import { MONEDAS, type Moneda } from './facturacion.js';
import { sumarDias, textoOpcional } from './negocio.js';

// --- P6 · Finanzas y conciliación bancaria ----------------------------------------------------

const fechaSchema = z.iso.date();
const redondear = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const MAX_MONTO = 999_999_999_999;

export const TIPOS_CUENTA = ['banco', 'caja'] as const;
export type TipoCuenta = (typeof TIPOS_CUENTA)[number];
export const TIPO_CUENTA_NOMBRE: Record<TipoCuenta, string> = { banco: 'Banco', caja: 'Caja' };

/** Una cuenta de fondos: un banco (con extractos) o una caja (con movimientos a mano). */
export const cuentaFondosSchema = z.object({
  nombre: z.string().trim().min(2).max(80),
  tipo: z.enum(TIPOS_CUENTA),
  banco: textoOpcional(80),
  numero: textoOpcional(40),
  moneda: z.enum(MONEDAS).default('ARS'),
  saldoInicial: z.number().min(-MAX_MONTO).max(MAX_MONTO).default(0),
  fechaSaldo: fechaSchema,
  activa: z.boolean().default(true),
});
export type CuentaFondosInput = z.input<typeof cuentaFondosSchema>;

export interface CuentaFondos {
  id: string;
  nombre: string;
  tipo: TipoCuenta;
  banco: string | null;
  numero: string | null;
  moneda: Moneda;
  saldoInicial: number;
  fechaSaldo: string;
  activa: boolean;
  /** Saldo inicial más todos los movimientos. */
  saldo: number;
  pendientes: number;
  ultimoMovimiento: string | null;
}

export const ESTADOS_MOVIMIENTO = ['pendiente', 'conciliado', 'explicado'] as const;
export type EstadoMovimiento = (typeof ESTADOS_MOVIMIENTO)[number];

/** Por qué un movimiento sin pareja está bien igual (comisiones, impuestos, etc.). */
export const CONCEPTOS_MOVIMIENTO = [
  'comision',
  'impuesto',
  'interes',
  'transferencia',
  'cobro_sin_registrar',
  'otro',
] as const;
export type ConceptoMovimiento = (typeof CONCEPTOS_MOVIMIENTO)[number];
export const CONCEPTO_MOVIMIENTO_NOMBRE: Record<ConceptoMovimiento, string> = {
  comision: 'Comisión bancaria',
  impuesto: 'Impuesto (débitos y créditos, IIBB)',
  interes: 'Interés',
  transferencia: 'Transferencia entre cuentas propias',
  cobro_sin_registrar: 'Cobro sin registrar (queda pendiente en cobranzas)',
  otro: 'Otro',
};

/** Movimiento cargado a mano (en cajas, o un banco sin extracto). Positivo entra, negativo sale. */
export const movimientoManualSchema = z.object({
  fecha: fechaSchema,
  descripcion: z.string().trim().min(2).max(200),
  referencia: textoOpcional(80),
  importe: z
    .number()
    .min(-MAX_MONTO)
    .max(MAX_MONTO)
    .refine((n) => redondear(n) !== 0, { error: 'El importe no puede ser cero.' }),
});
export type MovimientoManualInput = z.input<typeof movimientoManualSchema>;

export const TIPOS_PAREJA = ['cobro', 'gasto', 'reintegro'] as const;
export type TipoPareja = (typeof TIPOS_PAREJA)[number];
export const TIPO_PAREJA_NOMBRE: Record<TipoPareja, string> = {
  cobro: 'Cobro',
  gasto: 'Gasto',
  reintegro: 'Reintegro',
};

/** Un cobro, gasto o reintegro que puede ser la pareja de un movimiento (con su signo). */
export interface Candidato {
  tipo: TipoPareja;
  id: string;
  fecha: string;
  importe: number;
  descripcion: string;
}

export interface MovimientoBanco {
  id: string;
  fecha: string;
  descripcion: string;
  referencia: string | null;
  importe: number;
  estado: EstadoMovimiento;
  concepto: ConceptoMovimiento | null;
  nota: string | null;
  /** Gasto que propuso una regla (comisión, impuesto): crearlo lo confirma una persona. */
  gastoSugerido: SugerenciaMovimiento | null;
  /** Conciliado desde una sugerencia de pareo exacto (sin elegir a mano). */
  automatico: boolean;
  extractoId: string | null;
  parejas: Candidato[];
  /** Solo en los pendientes: la pareja exacta (si es única) y las opciones con mismo importe. */
  sugerencia: Candidato | null;
  opciones: Candidato[];
}

export interface Extracto {
  id: string;
  nombre: string;
  formato: FormatoExtracto;
  desde: string | null;
  hasta: string | null;
  nuevos: number;
  repetidos: number;
  creadoEl: string;
}

export interface ConciliacionCuenta {
  cuenta: CuentaFondos;
  movimientos: MovimientoBanco[];
  extractos: Extracto[];
  resumen: {
    total: number;
    conciliados: number;
    explicados: number;
    pendientes: number;
    /** Porcentaje de lo conciliado que salió del pareo exacto (cómo se mide P6). */
    automaticos: number;
  };
}

export const conciliarSchema = z.object({
  parejas: z
    .array(
      z
        .object({
          movimientoId: z.uuid(),
          cobros: z.array(z.uuid()).max(20).default([]),
          gastos: z.array(z.uuid()).max(20).default([]),
          automatico: z.boolean().default(false),
        })
        .refine((p) => p.cobros.length + p.gastos.length > 0, {
          error: 'Elegí al menos una pareja.',
          path: ['cobros'],
        }),
    )
    .min(1)
    .max(500),
});
export type ConciliarInput = z.input<typeof conciliarSchema>;

export const explicarSchema = z.object({
  concepto: z.enum(CONCEPTOS_MOVIMIENTO),
  nota: textoOpcional(300),
});

/** Un débito sin pareja (comisión, servicio) se convierte en gasto aprobado y queda conciliado. */
export const gastoDesdeMovimientoSchema = z.object({
  proveedor: z.string().trim().min(2).max(120),
  descripcion: z.string().trim().min(2).max(300),
  categoria: z.enum(CATEGORIAS_GASTO),
});

// --- Extractos CSV y OFX -----------------------------------------------------------------------

export const FORMATOS_EXTRACTO = ['csv', 'ofx'] as const;
export type FormatoExtracto = (typeof FORMATOS_EXTRACTO)[number];
export const EXTRACTO_MAX_MOVIMIENTOS = 5000;

export interface MovimientoExtracto {
  fecha: string;
  descripcion: string;
  referencia: string | null;
  importe: number;
  /** Identifica el movimiento para no cargarlo dos veces si se sube el mismo extracto. */
  huella: string;
}

export interface ExtractoLeido {
  formato: FormatoExtracto;
  movimientos: MovimientoExtracto[];
  /** Filas que no se pudieron leer (con su número de línea). */
  errores: string[];
}

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** «1.234,56», «1,234.56», «-1500», «(1500)» o «1500.5» → número; null si no es un número. */
export function leerNumero(texto: string): number | null {
  let s = texto.trim().replace(/[$\s]|ARS|USD/g, '');
  if (!s) return null;
  let negativo = false;
  if (/^\(.*\)$/.test(s)) {
    negativo = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) {
    negativo = !negativo;
    s = s.slice(1);
  } else if (s.endsWith('-')) {
    negativo = !negativo;
    s = s.slice(0, -1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }
  const coma = s.lastIndexOf(',');
  const punto = s.lastIndexOf('.');
  if (coma >= 0 && punto >= 0) {
    s = coma > punto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (coma >= 0) {
    s =
      /^\d{1,3}(,\d{3})+$/.test(s) && !/,\d{1,2}$/.test(s)
        ? s.replace(/,/g, '')
        : s.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = redondear(Number(s));
  return negativo ? -n : n;
}

/** «31/12/2026», «31-12-26», «2026-12-31» o «20261231» → «2026-12-31»; null si no es una fecha. */
export function leerFecha(texto: string): string | null {
  const s = texto.trim();
  let a: number, m: number, d: number;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (r) [a, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = /^(\d{4})(\d{2})(\d{2})/.exec(s)))
    [a, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s))) {
    [d, m, a] = [Number(r[1]), Number(r[2]), Number(r[3])];
    if (a < 100) a += 2000;
  } else return null;
  const fecha = `${String(a)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(`${fecha}T00:00:00Z`);
  return Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== fecha ? null : fecha;
}

/** Separa una línea de CSV respetando comillas («"Pago, cuota 1"» es un solo campo). */
function camposCsv(linea: string, sep: string): string[] {
  const campos: string[] = [];
  let actual = '';
  let comillas = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea.charAt(i);
    if (comillas) {
      if (c === '"' && linea[i + 1] === '"') {
        actual += '"';
        i++;
      } else if (c === '"') comillas = false;
      else actual += c;
    } else if (c === '"') comillas = true;
    else if (c === sep) {
      campos.push(actual);
      actual = '';
    } else actual += c;
  }
  campos.push(actual);
  return campos.map((x) => x.trim());
}

const COLUMNAS: Record<string, string[]> = {
  fecha: ['fecha', 'fecha valor', 'fecha operacion', 'fecha mov', 'date'],
  descripcion: ['descripcion', 'concepto', 'detalle', 'movimiento', 'description'],
  referencia: ['referencia', 'comprobante', 'nro', 'numero', 'nro comprobante', 'reference'],
  importe: ['importe', 'monto', 'amount', 'valor'],
  debito: ['debito', 'debitos', 'debe', 'egreso', 'egresos', 'debit'],
  credito: ['credito', 'creditos', 'haber', 'ingreso', 'ingresos', 'credit'],
};

/** Con varios movimientos iguales el mismo día, cada repetición lleva su número en la huella. */
function conHuellas(
  prefijo: string,
  movs: Omit<MovimientoExtracto, 'huella'>[],
  ids: (string | null)[] = [],
): MovimientoExtracto[] {
  const vistos = new Map<string, number>();
  return movs.map((m, i) => {
    const id = ids[i];
    if (id) return { ...m, huella: `${prefijo}:${id}` };
    const base = `${m.fecha}|${m.importe.toFixed(2)}|${sinAcentos(m.descripcion).replace(/\s+/g, ' ')}`;
    const n = (vistos.get(base) ?? 0) + 1;
    vistos.set(base, n);
    return { ...m, huella: `${prefijo}:${base}|${String(n)}` };
  });
}

const separadorDe = (linea: string) =>
  [';', '\t', ','].reduce((mejor, s) =>
    linea.split(s).length > linea.split(mejor).length ? s : mejor,
  );

/**
 * La fila de títulos: la primera con las columnas «Fecha» y «Descripción». Algunos bancos ponen
 * antes renglones como «Fecha de emisión: …», que también nombran una fecha. Si ninguna tiene las
 * dos, la primera que nombra una fecha (para poder decir qué falta).
 */
function filaDeTitulos(lineas: string[]): number {
  const i = lineas.findIndex((l) => {
    const titulos = camposCsv(l, separadorDe(l)).map(sinAcentos);
    return ['fecha', 'descripcion'].every((c) => titulos.some((t) => COLUMNAS[c]?.includes(t)));
  });
  return i >= 0 ? i : lineas.findIndex((l) => /fecha|date/i.test(l));
}

export function leerCsv(texto: string): ExtractoLeido {
  const lineas = texto.split(/\r?\n/).filter((l) => l.trim() !== '');
  const errores: string[] = [];
  const iCab = filaDeTitulos(lineas);
  if (iCab < 0) {
    return {
      formato: 'csv',
      movimientos: [],
      errores: ['No encontré la fila de títulos (con «Fecha»).'],
    };
  }
  const cab = lineas[iCab] ?? '';
  const sep = separadorDe(cab);
  const titulos = camposCsv(cab, sep).map(sinAcentos);
  const col = (clave: string) => titulos.findIndex((t) => COLUMNAS[clave]?.includes(t));
  const [cFecha, cDesc, cRef, cImp, cDeb, cCred] = [
    'fecha',
    'descripcion',
    'referencia',
    'importe',
    'debito',
    'credito',
  ].map(col);
  if (cFecha === undefined || cFecha < 0 || cDesc === undefined || cDesc < 0) {
    return {
      formato: 'csv',
      movimientos: [],
      errores: ['Faltan las columnas «Fecha» y «Descripción».'],
    };
  }
  const conImporte = cImp !== undefined && cImp >= 0;
  const conDebCred = cDeb !== undefined && cDeb >= 0 && cCred !== undefined && cCred >= 0;
  if (!conImporte && !conDebCred) {
    return {
      formato: 'csv',
      movimientos: [],
      errores: ['Falta la columna «Importe» (o «Débito» y «Crédito»).'],
    };
  }
  const movs: Omit<MovimientoExtracto, 'huella'>[] = [];
  for (let i = iCab + 1; i < lineas.length; i++) {
    const c = camposCsv(lineas[i] ?? '', sep);
    const fecha = leerFecha(c[cFecha] ?? '');
    if (!fecha) {
      // Pies del extracto («Saldo final», totales): se saltean sin avisar si no traen una fecha.
      if (/\d/.test(c[cFecha] ?? '')) errores.push(`Línea ${String(i + 1)}: fecha inválida.`);
      continue;
    }
    let importe: number | null;
    if (conImporte) importe = leerNumero(c[cImp] ?? '');
    else {
      const deb = leerNumero(c[cDeb ?? -1] ?? '') ?? 0;
      const cred = leerNumero(c[cCred ?? -1] ?? '') ?? 0;
      importe = redondear(Math.abs(cred) - Math.abs(deb));
    }
    if (importe === null || importe === 0) {
      errores.push(`Línea ${String(i + 1)}: importe inválido.`);
      continue;
    }
    const descripcion = (c[cDesc] ?? '').slice(0, 200) || 'Sin descripción';
    const referencia =
      cRef !== undefined && cRef >= 0 ? (c[cRef] ?? '').slice(0, 80) || null : null;
    movs.push({ fecha, descripcion, referencia, importe });
  }
  return { formato: 'csv', movimientos: conHuellas('csv', movs), errores };
}

export function leerOfx(texto: string): ExtractoLeido {
  const errores: string[] = [];
  const bloques = texto.split(/<STMTTRN>/i).slice(1);
  const movs: Omit<MovimientoExtracto, 'huella'>[] = [];
  const ids: (string | null)[] = [];
  // OFX 1.x es SGML: las etiquetas pueden no cerrarse, así que se lee hasta el próximo «<».
  const campo = (b: string, tag: string) =>
    new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i').exec(b)?.[1]?.trim() ?? '';
  bloques.forEach((b, i) => {
    const fecha = leerFecha(campo(b, 'DTPOSTED'));
    const importe = leerNumero(campo(b, 'TRNAMT'));
    if (!fecha || importe === null || importe === 0) {
      errores.push(`Movimiento ${String(i + 1)}: sin fecha o importe.`);
      return;
    }
    const nombre = campo(b, 'NAME');
    const memo = campo(b, 'MEMO');
    const descripcion =
      [nombre, memo && memo !== nombre ? memo : ''].filter(Boolean).join(' · ').slice(0, 200) ||
      'Sin descripción';
    const referencia = (campo(b, 'CHECKNUM') || campo(b, 'REFNUM')).slice(0, 80) || null;
    movs.push({ fecha, descripcion, referencia, importe });
    ids.push(campo(b, 'FITID').slice(0, 120) || null);
  });
  if (bloques.length === 0) errores.push('El OFX no tiene movimientos (<STMTTRN>).');
  return { formato: 'ofx', movimientos: conHuellas('ofx', movs, ids), errores };
}

/** Lee un extracto: OFX si lo parece, si no CSV. */
export function leerExtracto(texto: string): ExtractoLeido {
  // Sin la marca de orden de bytes (BOM) que agregan algunos exportadores.
  const limpio = texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
  const leido = /<OFX>|<STMTTRN>/i.test(limpio) ? leerOfx(limpio) : leerCsv(limpio);
  if (leido.movimientos.length > EXTRACTO_MAX_MOVIMIENTOS) {
    return {
      ...leido,
      movimientos: [],
      errores: [`Más de ${String(EXTRACTO_MAX_MOVIMIENTOS)} movimientos: partilo por período.`],
    };
  }
  return leido;
}

// --- Pareo exacto ------------------------------------------------------------------------------

/** Días de diferencia que se toleran entre el banco y el comprobante (acreditaciones, clearing). */
export const DIAS_PAREO = 3;

/**
 * Pareo exacto: mismo importe (al centavo y con el mismo signo) y fecha a `DIAS_PAREO` días o
 * menos. La sugerencia es la opción más cercana solo si no empata con otra; cada cobro o gasto
 * se sugiere a un solo movimiento. Los empates quedan como opciones para que elija la persona.
 */
export function parearExacto(
  movimientos: readonly { id: string; fecha: string; importe: number }[],
  candidatos: readonly Candidato[],
): Map<string, { sugerencia: Candidato | null; opciones: Candidato[] }> {
  const cents = (n: number) => Math.round(n * 100);
  const res = new Map<string, { sugerencia: Candidato | null; opciones: Candidato[] }>();
  const pares: { m: string; c: Candidato; dist: number }[] = [];
  for (const m of movimientos) {
    const opciones = candidatos
      .map((c) => ({ c, dist: Math.abs(diasEntre(m.fecha, c.fecha)) }))
      .filter((o) => cents(o.c.importe) === cents(m.importe) && o.dist <= DIAS_PAREO)
      .sort((x, y) => x.dist - y.dist);
    res.set(m.id, { sugerencia: null, opciones: opciones.map((o) => o.c) });
    for (const o of opciones) pares.push({ m: m.id, c: o.c, dist: o.dist });
  }
  pares.sort((x, y) => x.dist - y.dist);
  const movLibre = new Set(movimientos.map((m) => m.id));
  const candLibre = new Set(candidatos.map((c) => `${c.tipo}:${c.id}`));
  const clave = (c: Candidato) => `${c.tipo}:${c.id}`;
  for (const p of pares) {
    if (!movLibre.has(p.m) || !candLibre.has(clave(p.c))) continue;
    const empataMov = pares.some(
      (o) => o.m === p.m && o.dist === p.dist && o.c !== p.c && candLibre.has(clave(o.c)),
    );
    const empataCand = pares.some(
      (o) => clave(o.c) === clave(p.c) && o.dist === p.dist && o.m !== p.m && movLibre.has(o.m),
    );
    if (empataMov || empataCand) continue;
    const r = res.get(p.m);
    if (r) r.sugerencia = p.c;
    movLibre.delete(p.m);
    candLibre.delete(clave(p.c));
  }
  return res;
}

// --- Flujo de fondos ---------------------------------------------------------------------------

export interface SemanaFlujo {
  desde: string;
  hasta: string;
  cobros: number;
  pagos: number;
  saldo: number;
}

export interface FlujoFondos {
  moneda: Moneda;
  hoy: string;
  saldo: number;
  cuentas: { id: string; nombre: string; tipo: TipoCuenta; saldo: number }[];
  /** Últimos seis meses, con lo que entró y salió según los movimientos. */
  meses: { mes: string; ingresos: number; egresos: number }[];
  /** Próximas semanas: facturas por cobrar según su vencimiento y reintegros por pagar. */
  semanas: SemanaFlujo[];
  vencido: number;
}

/**
 * Proyección semanal desde hoy: lo vencido (por cobrar o por pagar) cae en la primera semana,
 * lo demás en la semana de su fecha; lo que queda después del horizonte no entra.
 */
export function proyectarFlujo(
  hoy: string,
  saldo: number,
  porCobrar: readonly { fecha: string; importe: number }[],
  porPagar: readonly { fecha: string; importe: number }[],
  semanas = 8,
): SemanaFlujo[] {
  const res: SemanaFlujo[] = [];
  let acumulado = saldo;
  for (let i = 0; i < semanas; i++) {
    const desde = sumarDias(hoy, i * 7);
    const hasta = sumarDias(desde, 6);
    const enSemana = (f: string) => (i === 0 ? f <= hasta : f >= desde && f <= hasta);
    const cobros = redondear(
      porCobrar.filter((c) => enSemana(c.fecha)).reduce((s, c) => s + c.importe, 0),
    );
    const pagos = redondear(
      porPagar.filter((p) => enSemana(p.fecha)).reduce((s, p) => s + p.importe, 0),
    );
    acumulado = redondear(acumulado + cobros - pagos);
    res.push({ desde, hasta, cobros, pagos, saldo: acumulado });
  }
  return res;
}
