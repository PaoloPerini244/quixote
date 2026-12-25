import type { ColumnType, Generated } from 'kysely';
import type { TablasMotor } from '@paoloperini/motor';
import type {
  CategoriaGasto,
  ConceptoMovimiento,
  EstadoMovimiento,
  FormatoExtracto,
  TipoCuenta,
  CondicionIvaCliente,
  EstadoGasto,
  EstadoReintegro,
  EtapaRecordatorio,
  MedioCobro,
  PagadoPor,
  RefacturarComo,
  CondicionIvaEmpresa,
  EstadoHora,
  EstadoPresupuesto,
  EstadoProyecto,
  EstadoComprobante,
  EstadoPedido,
  Letra,
  Moneda,
  ParteComprobante,
  Rol,
  TipoComprobante,
  TipoFacturacion,
  SugerenciaMovimiento,
} from '@quixote/shared';

type CreadoEl = ColumnType<Date, never, never>;

/** Cada cuenta (Freelancer o Empresas) es un tenant: todas las tablas de negocio llevan `tenant_id`. */
export interface TenantsTable {
  id: Generated<string>;
  name: string;
  plan: 'freelancer' | 'empresas';
  /** Solo en las cuentas de ejemplo de los invitados: se borran al pasar esta fecha. */
  demo_vence_el: Date | null;
  created_at: CreadoEl;
}

export interface PedidosAccesoTable {
  id: Generated<string>;
  nombre: string;
  email: string;
  empresa: string | null;
  mensaje: string | null;
  ip_hash: string;
  estado: ColumnType<EstadoPedido, EstadoPedido | undefined, EstadoPedido>;
  creado_el: CreadoEl;
}

export interface InvitacionesTable {
  id: Generated<string>;
  pedido_id: string;
  token_hash: string;
  vence_el: Date;
  usada_el: Date | null;
  revocada_el: Date | null;
  tenant_id: string | null;
  creado_el: CreadoEl;
}

/** Con RLS: solo se leen y escriben dentro de `withTenant`. */
export interface UsuariosTable {
  id: Generated<string>;
  tenant_id: string;
  nombre: string;
  email: string;
  rol: Rol;
  creado_el: CreadoEl;
}

export interface SesionesTable {
  id: Generated<string>;
  token_hash: string;
  tipo: 'admin' | 'invitado';
  tenant_id: string | null;
  usuario_id: string | null;
  viendo_como_id: string | null;
  vence_el: Date;
  creado_el: CreadoEl;
}

/** Con default en la base: opcional al insertar. */
type ConDefault<T> = ColumnType<T, T | undefined, T>;

export interface EmpresasTable {
  tenant_id: string;
  razon_social: string;
  cuit: string | null;
  domicilio: string | null;
  condicion_iva: CondicionIvaEmpresa | null;
  actualizado_el: ConDefault<Date>;
}

export interface ServiciosTable {
  id: Generated<string>;
  tenant_id: string;
  nombre: string;
  tarifa_hora: number;
  tareas_sugeridas: ConDefault<string[]>;
  activo: ConDefault<boolean>;
  creado_el: CreadoEl;
}

export interface ClientesTable {
  id: Generated<string>;
  tenant_id: string;
  nombre: string;
  cuit: string | null;
  condicion_iva: ConDefault<CondicionIvaCliente>;
  email: string | null;
  telefono: string | null;
  domicilio: string | null;
  origen: ConDefault<'manual' | 'csv' | 'trebol'>;
  creado_el: CreadoEl;
}

export interface PresupuestosTable {
  id: Generated<string>;
  tenant_id: string;
  numero: number;
  cliente_id: string;
  titulo: string;
  tipo_facturacion: TipoFacturacion;
  horas_estimadas: number | null;
  servicio_id: string | null;
  estado: ConDefault<EstadoPresupuesto>;
  valido_hasta: string | null;
  creado_el: CreadoEl;
}

export interface PresupuestoItemsTable {
  id: Generated<string>;
  tenant_id: string;
  presupuesto_id: string;
  orden: number;
  descripcion: string;
  cantidad: number;
  precio_unitario: number;
}

export interface ProyectosTable {
  id: Generated<string>;
  tenant_id: string;
  cliente_id: string;
  nombre: string;
  tipo_facturacion: TipoFacturacion;
  presupuesto_horas: number | null;
  presupuesto_monto: number | null;
  tarifa_hora: number | null;
  estado: ConDefault<EstadoProyecto>;
  origen: ConDefault<'manual' | 'presupuesto' | 'trebol'>;
  presupuesto_id: string | null;
  lider_id: string | null;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  creado_el: CreadoEl;
}

export interface ProyectoMiembrosTable {
  tenant_id: string;
  proyecto_id: string;
  usuario_id: string;
  tarifa_hora: number | null;
}

export interface TareasTable {
  id: Generated<string>;
  tenant_id: string;
  proyecto_id: string;
  nombre: string;
  horas_estimadas: number | null;
  hecha: ConDefault<boolean>;
  orden: number;
}

export interface HitosTable {
  id: Generated<string>;
  tenant_id: string;
  proyecto_id: string;
  nombre: string;
  monto: number;
  fecha: string | null;
  estado: ConDefault<'pendiente' | 'cumplido' | 'facturado'>;
  comprobante_id: ConDefault<string | null>;
}

export interface HorasTable {
  id: Generated<string>;
  tenant_id: string;
  usuario_id: string;
  proyecto_id: string;
  tarea_id: string | null;
  fecha: string;
  minutos: number;
  descripcion: string;
  facturable: ConDefault<boolean>;
  tarifa_hora: ConDefault<number>;
  estado: ConDefault<EstadoHora>;
  aprobado_por: string | null;
  revisado_el: Date | null;
  motivo_rechazo: string | null;
  creado_el: CreadoEl;
  comprobante_id: ConDefault<string | null>;
}

export interface CronometrosTable {
  tenant_id: string;
  usuario_id: string;
  proyecto_id: string;
  tarea_id: string | null;
  descripcion: ConDefault<string>;
  facturable: ConDefault<boolean>;
  iniciado_el: ConDefault<Date>;
}

export interface AvisosTable {
  id: Generated<string>;
  tenant_id: string;
  usuario_id: string;
  titulo: string;
  detalle: string | null;
  enlace: string | null;
  ejecucion_id: string | null;
  leido_el: Date | null;
  creado_el: CreadoEl;
}

/** Las tablas del motor (`rules`, `outbox_events`, `executions`…) las declara el paquete. */
export interface Database extends TablasMotor {
  tenants: TenantsTable;
  pedidos_acceso: PedidosAccesoTable;
  invitaciones: InvitacionesTable;
  usuarios: UsuariosTable;
  sesiones: SesionesTable;
  empresas: EmpresasTable;
  servicios: ServiciosTable;
  clientes: ClientesTable;
  presupuestos: PresupuestosTable;
  presupuesto_items: PresupuestoItemsTable;
  proyectos: ProyectosTable;
  proyecto_miembros: ProyectoMiembrosTable;
  tareas: TareasTable;
  hitos: HitosTable;
  horas: HorasTable;
  cronometros: CronometrosTable;
  talonarios: TalonariosTable;
  numeradores: NumeradoresTable;
  comprobantes: ComprobantesTable;
  comprobante_items: ComprobanteItemsTable;
  contadores: ContadoresTable;
  archivos: ArchivosTable;
  cobros: CobrosTable;
  imputaciones: ImputacionesTable;
  recordatorios: RecordatoriosTable;
  gastos: GastosTable;
  cuentas_fondos: CuentasFondosTable;
  extractos: ExtractosTable;
  movimientos: MovimientosTable;
  conciliaciones: ConciliacionesTable;
  avisos: AvisosTable;
}

export interface TalonariosTable {
  id: Generated<string>;
  tenant_id: string;
  punto_venta: number;
  descripcion: string;
  activo: ConDefault<boolean>;
  creado_el: CreadoEl;
}

export interface NumeradoresTable {
  tenant_id: string;
  talonario_id: string;
  tipo: TipoComprobante;
  letra: Letra;
  ultimo: number;
}

export interface ComprobantesTable {
  id: Generated<string>;
  tenant_id: string;
  tipo: TipoComprobante;
  letra: Letra;
  talonario_id: string;
  numero: number | null;
  estado: ConDefault<EstadoComprobante>;
  cliente_id: string;
  proyecto_id: string | null;
  asociado_id: string | null;
  moneda: ConDefault<Moneda>;
  neto: ConDefault<number>;
  iva: ConDefault<number>;
  total: ConDefault<number>;
  observaciones: string | null;
  fecha: string | null;
  emisor: ColumnType<ParteComprobante | null, string | null, string | null>;
  receptor: ColumnType<ParteComprobante | null, string | null, string | null>;
  creado_por: string | null;
  creado_el: CreadoEl;
  emitido_el: Date | null;
  enviado_el: Date | null;
  enviado_a: string | null;
}

export interface ComprobanteItemsTable {
  id: Generated<string>;
  tenant_id: string;
  comprobante_id: string;
  descripcion: string;
  cantidad: number;
  precio_unitario: number;
  alicuota_iva: number;
  neto: number;
  iva: number;
  orden: number;
}

export interface ContadoresTable {
  tenant_id: string;
  clave: string;
  ultimo: number;
}

export interface ArchivosTable {
  id: Generated<string>;
  tenant_id: string;
  nombre: string;
  tipo: string;
  tamano: number;
  clave: string | null;
  contenido: Buffer | null;
  creado_por: string | null;
  creado_el: CreadoEl;
}

export interface CobrosTable {
  id: Generated<string>;
  tenant_id: string;
  numero: number;
  cliente_id: string;
  fecha: string;
  medio: MedioCobro;
  referencia: string | null;
  importe: number;
  retenciones: ConDefault<number>;
  moneda: ConDefault<Moneda>;
  tipo_cambio: ConDefault<number | null>;
  anulado_el: Date | null;
  creado_por: string | null;
  creado_el: CreadoEl;
}

export interface ImputacionesTable {
  id: Generated<string>;
  tenant_id: string;
  cobro_id: string;
  comprobante_id: string;
  importe: number;
  importe_cobro: ConDefault<number | null>;
}

export interface RecordatoriosTable {
  id: Generated<string>;
  tenant_id: string;
  comprobante_id: string;
  etapa: EtapaRecordatorio;
  enviado_a: string;
  enviado_el: ColumnType<Date, Date | undefined, never>;
}

export interface GastosTable {
  id: Generated<string>;
  tenant_id: string;
  fecha: string;
  proveedor: string;
  cuit: string | null;
  descripcion: string;
  categoria: CategoriaGasto;
  moneda: ConDefault<Moneda>;
  neto: number;
  iva: ConDefault<number>;
  total: ColumnType<number, never, never>;
  proyecto_id: string | null;
  refacturable: ConDefault<boolean>;
  refacturar_como: ConDefault<RefacturarComo>;
  comprobante_id: string | null;
  pagado_por: ConDefault<PagadoPor>;
  usuario_id: string;
  estado: ConDefault<EstadoGasto>;
  revisado_por: string | null;
  revisado_el: Date | null;
  motivo_rechazo: string | null;
  reintegro: ConDefault<EstadoReintegro>;
  reintegrado_el: Date | null;
  archivo_id: string | null;
  creado_el: CreadoEl;
}

export interface CuentasFondosTable {
  id: Generated<string>;
  tenant_id: string;
  nombre: string;
  tipo: TipoCuenta;
  banco: string | null;
  numero: string | null;
  moneda: ConDefault<Moneda>;
  saldo_inicial: ConDefault<number>;
  fecha_saldo: string;
  activa: ConDefault<boolean>;
  creado_el: CreadoEl;
}

export interface ExtractosTable {
  id: Generated<string>;
  tenant_id: string;
  cuenta_id: string;
  archivo_id: string | null;
  nombre: string;
  formato: FormatoExtracto;
  desde: string | null;
  hasta: string | null;
  nuevos: number;
  repetidos: number;
  creado_por: string | null;
  creado_el: CreadoEl;
}

export interface MovimientosTable {
  id: Generated<string>;
  tenant_id: string;
  cuenta_id: string;
  extracto_id: string | null;
  fecha: string;
  descripcion: string;
  referencia: string | null;
  importe: number;
  huella: string | null;
  estado: ConDefault<EstadoMovimiento>;
  concepto: ConceptoMovimiento | null;
  nota: string | null;
  sugerencia: ColumnType<SugerenciaMovimiento | null, string | null, string | null>;
  automatico: ConDefault<boolean>;
  conciliado_por: string | null;
  conciliado_el: Date | null;
  creado_por: string | null;
  creado_el: CreadoEl;
}

export interface ConciliacionesTable {
  id: Generated<string>;
  tenant_id: string;
  movimiento_id: string;
  cobro_id: string | null;
  gasto_id: string | null;
  importe: number;
}
