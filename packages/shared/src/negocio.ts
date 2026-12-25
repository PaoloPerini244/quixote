import { z } from 'zod';

// --- P0 · Puesta en marcha -------------------------------------------------------------------

export const CONDICIONES_IVA_EMPRESA = ['monotributo', 'responsable_inscripto'] as const;
export type CondicionIvaEmpresa = (typeof CONDICIONES_IVA_EMPRESA)[number];

export const CONDICIONES_IVA_CLIENTE = [
  'responsable_inscripto',
  'monotributo',
  'exento',
  'consumidor_final',
  'exterior',
] as const;
export type CondicionIvaCliente = (typeof CONDICIONES_IVA_CLIENTE)[number];

export const CONDICION_IVA_NOMBRE: Record<CondicionIvaCliente, string> = {
  responsable_inscripto: 'Responsable inscripto',
  monotributo: 'Monotributo',
  exento: 'Exento',
  consumidor_final: 'Consumidor final',
  exterior: 'Cliente del exterior',
};

/** Letras de factura que puede emitir la empresa según su condición frente al IVA (P0). */
export function letrasPara(condicion: CondicionIvaEmpresa): ('A' | 'B' | 'C')[] {
  return condicion === 'monotributo' ? ['C'] : ['A', 'B'];
}

/** CUIT de 11 dígitos con su dígito verificador (módulo 11). Acepta guiones y espacios. */
export function cuitValido(valor: string): boolean {
  const d = valor.replace(/[-\s]/g, '');
  if (!/^\d{11}$/.test(d)) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((acc, p, i) => acc + p * Number(d[i]), 0);
  const resto = 11 - (suma % 11);
  const verificador = resto === 11 ? 0 : resto === 10 ? 9 : resto;
  return verificador === Number(d[10]);
}

/** CUIT opcional: vacío → undefined; si viene, se guarda solo con dígitos. */
export const cuitSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[-\s]/g, ''))
  .refine((v) => v === '' || cuitValido(v), 'El CUIT no es válido.')
  .transform((v) => (v === '' ? undefined : v))
  .optional();

export const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? undefined : v))
    .optional();

export const empresaSchema = z.object({
  razonSocial: z.string().trim().min(2).max(120),
  cuit: cuitSchema,
  domicilio: textoOpcional(200),
  condicionIva: z.enum(CONDICIONES_IVA_EMPRESA),
});
export type EmpresaInput = z.input<typeof empresaSchema>;

export const servicioSchema = z.object({
  nombre: z.string().trim().min(2).max(80),
  tarifaHora: z.number().min(0).max(1e9),
  tareasSugeridas: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
  activo: z.boolean().default(true),
});
export type ServicioInput = z.input<typeof servicioSchema>;

/** Pasos de la puesta en marcha con su avance; los que llegan en otros hitos van como `proximo`. */
export interface PasoPuesta {
  clave: 'empresa' | 'iva' | 'talonario' | 'cuentas' | 'tarifas' | 'clientes' | 'equipo';
  titulo: string;
  hecho: boolean;
  proximo?: boolean;
}

export interface Empresa {
  razonSocial: string;
  cuit: string | null;
  domicilio: string | null;
  condicionIva: CondicionIvaEmpresa | null;
  letras: ('A' | 'B' | 'C')[];
}

export interface PuestaEnMarcha {
  empresa: Empresa | null;
  pasos: PasoPuesta[];
  avance: number;
}

export interface Servicio {
  id: string;
  nombre: string;
  tarifaHora: number;
  tareasSugeridas: string[];
  activo: boolean;
}

// --- Clientes --------------------------------------------------------------------------------

export const clienteSchema = z.object({
  nombre: z.string().trim().min(2).max(120),
  cuit: cuitSchema,
  condicionIva: z.enum(CONDICIONES_IVA_CLIENTE).default('consumidor_final'),
  email: z
    .string()
    .trim()
    .pipe(z.union([z.email().max(160), z.literal('')]))
    .optional()
    .transform((v) => v || undefined),
  telefono: textoOpcional(40),
  domicilio: textoOpcional(200),
});
export type ClienteInput = z.input<typeof clienteSchema>;

/** Importación por CSV: hasta 500 filas por vez. */
export const MAX_IMPORTAR = 500;
export const importarClientesSchema = z.object({
  clientes: z.array(clienteSchema).min(1).max(MAX_IMPORTAR),
});

export interface Cliente {
  id: string;
  nombre: string;
  cuit: string | null;
  condicionIva: CondicionIvaCliente;
  email: string | null;
  telefono: string | null;
  domicilio: string | null;
  proyectos: number;
}

/** Separa una línea de CSV respetando comillas (`"a, b"`) y comillas dobles escapadas (`""`). */
function partirLinea(linea: string, sep: string): string[] {
  const campos: string[] = [];
  let actual = '';
  let comillas = false;
  for (let i = 0; i < linea.length; i++) {
    const ch = linea.charAt(i);
    if (comillas) {
      if (ch === '"' && linea[i + 1] === '"') {
        actual += '"';
        i++;
      } else if (ch === '"') comillas = false;
      else actual += ch;
    } else if (ch === '"') comillas = true;
    else if (ch === sep) {
      campos.push(actual.trim());
      actual = '';
    } else actual += ch;
  }
  campos.push(actual.trim());
  return campos;
}

const COLUMNAS_CSV: Record<string, keyof ClienteInput> = {
  nombre: 'nombre',
  'razon social': 'nombre',
  'razón social': 'nombre',
  cuit: 'cuit',
  email: 'email',
  mail: 'email',
  telefono: 'telefono',
  teléfono: 'telefono',
  domicilio: 'domicilio',
  'condicion iva': 'condicionIva',
  'condición iva': 'condicionIva',
};

/**
 * Lee un CSV de clientes (coma o punto y coma, con encabezado). Devuelve las filas válidas y los
 * errores por número de línea, para mostrarlos antes de importar.
 */
export function leerCsvClientes(texto: string): {
  validos: z.output<typeof clienteSchema>[];
  errores: { linea: number; mensaje: string }[];
} {
  const lineas = texto.replace(/^\uFEFF/, '').split(/\r?\n/);
  const encabezado = lineas[0] ?? '';
  const sep = encabezado.split(';').length > encabezado.split(',').length ? ';' : ',';
  const columnas = partirLinea(encabezado, sep).map((c) => COLUMNAS_CSV[c.toLowerCase()]);
  const validos: z.output<typeof clienteSchema>[] = [];
  const errores: { linea: number; mensaje: string }[] = [];
  if (!columnas.includes('nombre')) {
    return { validos, errores: [{ linea: 1, mensaje: 'Falta la columna «nombre».' }] };
  }
  lineas.slice(1).forEach((linea, i) => {
    if (!linea.trim()) return;
    const fila: Record<string, string> = {};
    partirLinea(linea, sep).forEach((valor, j) => {
      const col = columnas[j];
      if (col) fila[col] = valor;
    });
    if (fila.condicionIva) {
      fila.condicionIva = fila.condicionIva.toLowerCase().replace(/\s+/g, '_');
    }
    const r = clienteSchema.safeParse(fila);
    if (r.success) validos.push(r.data);
    else errores.push({ linea: i + 2, mensaje: r.error.issues[0]?.message ?? 'Fila inválida.' });
  });
  return { validos, errores };
}

// --- P1 · Presupuestos y proyectos -----------------------------------------------------------

export const TIPOS_FACTURACION = ['horas', 'hitos', 'cerrado', 'abono'] as const;
export type TipoFacturacion = (typeof TIPOS_FACTURACION)[number];
export const TIPO_FACTURACION_NOMBRE: Record<TipoFacturacion, string> = {
  horas: 'Por horas',
  hitos: 'Por hitos',
  cerrado: 'Precio cerrado',
  abono: 'Abono mensual',
};

const fechaSchema = z.iso.date();

export const presupuestoSchema = z.object({
  clienteId: z.uuid(),
  titulo: z.string().trim().min(2).max(120),
  tipoFacturacion: z.enum(TIPOS_FACTURACION),
  servicioId: z.uuid().optional(),
  horasEstimadas: z.number().min(0).max(100000).optional(),
  validoHasta: fechaSchema.optional(),
  items: z
    .array(
      z.object({
        descripcion: z.string().trim().min(1).max(200),
        cantidad: z.number().positive().max(100000),
        precioUnitario: z.number().min(0).max(1e9),
      }),
    )
    .min(1)
    .max(50),
});
export type PresupuestoInput = z.input<typeof presupuestoSchema>;

export const ESTADOS_PRESUPUESTO = ['borrador', 'enviado', 'aceptado', 'rechazado'] as const;
export type EstadoPresupuesto = (typeof ESTADOS_PRESUPUESTO)[number];

export interface Presupuesto {
  id: string;
  numero: number;
  cliente: { id: string; nombre: string };
  titulo: string;
  tipoFacturacion: TipoFacturacion;
  servicioId: string | null;
  horasEstimadas: number | null;
  estado: EstadoPresupuesto;
  validoHasta: string | null;
  total: number;
  proyectoId: string | null;
  items: { descripcion: string; cantidad: number; precioUnitario: number }[];
}

export const proyectoSchema = z
  .object({
    clienteId: z.uuid(),
    nombre: z.string().trim().min(2).max(120),
    tipoFacturacion: z.enum(TIPOS_FACTURACION),
    presupuestoHoras: z.number().min(0).max(100000).optional(),
    presupuestoMonto: z.number().min(0).max(1e10).optional(),
    tarifaHora: z.number().min(0).max(1e9).optional(),
    liderId: z.uuid().optional(),
    servicioId: z.uuid().optional(),
    fechaInicio: fechaSchema.optional(),
    fechaFin: fechaSchema.optional(),
    miembros: z
      .array(z.object({ usuarioId: z.uuid(), tarifaHora: z.number().min(0).max(1e9).optional() }))
      .max(50)
      .default([]),
  })
  .refine((p) => !p.fechaInicio || !p.fechaFin || p.fechaFin >= p.fechaInicio, {
    error: 'La fecha de fin no puede ser anterior al inicio.',
    path: ['fechaFin'],
  });
export type ProyectoInput = z.input<typeof proyectoSchema>;

export const ESTADOS_PROYECTO = ['activo', 'pausado', 'terminado'] as const;
export type EstadoProyecto = (typeof ESTADOS_PROYECTO)[number];

export const tareaSchema = z.object({
  nombre: z.string().trim().min(1).max(120),
  horasEstimadas: z.number().min(0).max(100000).optional(),
});
export const hitoSchema = z.object({
  nombre: z.string().trim().min(1).max(120),
  monto: z.number().min(0).max(1e10),
  fecha: fechaSchema.optional(),
});

/** Avisos del consumo del presupuesto: se marca al llegar al 80 %. */
export const ALERTA_CONSUMO = 0.8;

/** Parte del presupuesto en horas ya usada (0 a 1 o más); null si el proyecto no tiene. */
export function consumo(horasUsadas: number, presupuestoHoras: number | null): number | null {
  if (!presupuestoHoras) return null;
  return horasUsadas / presupuestoHoras;
}

export interface ProyectoResumen {
  id: string;
  nombre: string;
  cliente: { id: string; nombre: string };
  tipoFacturacion: TipoFacturacion;
  estado: EstadoProyecto;
  origen: 'manual' | 'presupuesto' | 'trebol';
  lider: { id: string; nombre: string } | null;
  presupuestoHoras: number | null;
  presupuestoMonto: number | null;
  horasUsadas: number;
  consumo: number | null;
  fechaFin: string | null;
}

export interface ProyectoDetalle extends ProyectoResumen {
  tarifaHora: number | null;
  fechaInicio: string | null;
  presupuestoId: string | null;
  miembros: { usuarioId: string; nombre: string; tarifaHora: number | null }[];
  tareas: { id: string; nombre: string; horasEstimadas: number | null; hecha: boolean }[];
  /** `monto` en null para quien no ve montos (el miembro del equipo). */
  hitos: {
    id: string;
    nombre: string;
    monto: number | null;
    fecha: string | null;
    estado: string;
  }[];
  /** Lo que el usuario en uso puede hacer en este proyecto. */
  puedeEditar: boolean;
}

// --- P2 · Horas ------------------------------------------------------------------------------

export const ESTADOS_HORA = ['borrador', 'enviada', 'aprobada', 'rechazada'] as const;
export type EstadoHora = (typeof ESTADOS_HORA)[number];

/** Un cronómetro prendido más de esto se marca como olvidado. */
export const CRONOMETRO_OLVIDADO_HORAS = 10;

export const horaSchema = z.object({
  proyectoId: z.uuid(),
  tareaId: z.uuid().optional(),
  fecha: fechaSchema,
  minutos: z.number().int().min(1).max(1440),
  descripcion: z.string().trim().min(1).max(500),
  facturable: z.boolean().default(true),
});
export type HoraInput = z.input<typeof horaSchema>;

export const cronometroSchema = z.object({
  proyectoId: z.uuid(),
  tareaId: z.uuid().optional(),
  descripcion: z.string().trim().max(500).default(''),
  facturable: z.boolean().default(true),
});

export const revisionSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(500),
  aprobar: z.boolean(),
  motivo: z.string().trim().max(300).optional(),
});

export interface Hora {
  id: string;
  usuario: { id: string; nombre: string };
  proyecto: { id: string; nombre: string };
  tarea: { id: string; nombre: string } | null;
  fecha: string;
  minutos: number;
  descripcion: string;
  facturable: boolean;
  tarifaHora: number;
  estado: EstadoHora;
  motivoRechazo: string | null;
}

export interface Cronometro {
  proyecto: { id: string; nombre: string };
  tarea: { id: string; nombre: string } | null;
  descripcion: string;
  facturable: boolean;
  iniciadoEl: string;
}

/** Lunes de la semana de una fecha `YYYY-MM-DD` (las horas se envían por semana). */
export function inicioSemana(fecha: string): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  const dia = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dia);
  return d.toISOString().slice(0, 10);
}

/** Suma días a una fecha `YYYY-MM-DD`. */
export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** 90 → «1:30». */
export function formatoHoras(minutos: number): string {
  return `${String(Math.floor(minutos / 60))}:${String(minutos % 60).padStart(2, '0')}`;
}
