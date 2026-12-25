/**
 * Tipos del motor. El núcleo no conoce ninguna app: habla de «entidades» (contacto, oportunidad,
 * factura…) y de «registros» (una fila de esa entidad, como objeto plano). Cada app le pasa su
 * catálogo (qué disparadores y acciones existen) y un adaptador de datos (cómo leer sus tablas).
 */

/** Un registro tal como lo ven las condiciones: campos planos o anidados (`contacto.etiquetas`). */
export type Registro = Record<string, unknown>;

// ─── Reglas ───

export type Operador =
  | 'igual'
  | 'distinto'
  | 'mayor'
  | 'mayor_igual'
  | 'menor'
  | 'menor_igual'
  | 'contiene'
  | 'no_contiene'
  | 'en'
  | 'vacio'
  | 'no_vacio';

export interface Condicion {
  campo: string;
  op: Operador;
  valor?: unknown;
}

/** «Todas» es Y, «alguna» es O. Se pueden anidar. */
export type GrupoCondiciones =
  | { todas: Array<Condicion | GrupoCondiciones> }
  | {
      alguna: Array<Condicion | GrupoCondiciones>;
    };

export type Disparador =
  | { tipo: 'evento'; evento: string }
  | { tipo: 'inactividad'; entidad: string; dias: number }
  | { tipo: 'manual'; entidad: string };

export type Paso =
  | { tipo: 'accion'; accion: string; params: Record<string, unknown> }
  | {
      tipo: 'esperar';
      minutos?: number;
      horas?: number;
      dias?: number;
      /** Si termina fuera de horario, se corre al próximo momento hábil. */
      habil?: boolean;
    };

export interface DefinicionRegla {
  disparador: Disparador;
  condiciones?: GrupoCondiciones;
  /** Se revisa al despertar de cada espera: si se cumple, la secuencia se corta (cancelada). */
  salida?: GrupoCondiciones;
  pasos: Paso[];
}

export type EstadoRegla = 'activa' | 'pausada' | 'inactiva';

export type EstadoEjecucion =
  | 'pendiente'
  | 'corriendo'
  | 'esperando'
  | 'reintentando'
  | 'completada'
  | 'fallida'
  | 'cancelada'
  | 'salteada';

// ─── Eventos ───

/** De qué ejecución salió un evento y a qué profundidad: lo que corta los bucles. */
export interface Cadena {
  ejecucionId: string;
  reglaId: string;
  profundidad: number;
}

export interface NuevoEvento {
  orgId: string;
  tipo: string;
  entidad: string;
  registroId: string;
  datos?: Record<string, unknown>;
  /** Clave para no duplicar: un webhook repetido o la misma inactividad en el mismo período. */
  claveUnica?: string;
  /** Evento dirigido a una sola regla (inactividad, manual). */
  reglaId?: string;
}

// ─── Catálogo ───

/** Campo de un formulario del constructor (lo dibuja la pantalla, lo valida `validar`). */
export interface CampoParam {
  clave: string;
  etiqueta: string;
  tipo: 'texto' | 'texto_largo' | 'numero' | 'opcion';
  requerido?: boolean;
  opciones?: Array<{ valor: string; etiqueta: string }>;
  min?: number;
  max?: number;
}

export interface CampoEntidad {
  clave: string;
  etiqueta: string;
  tipo: 'texto' | 'numero' | 'fecha' | 'lista' | 'opcion';
  opciones?: Array<{ valor: string; etiqueta: string }>;
}

export interface DefEntidad {
  clave: string;
  etiqueta: string;
  campos: CampoEntidad[];
}

export interface DefDisparador {
  /** Tipo de evento que escucha (`oportunidad.etapa`) o, si es de inactividad, la clave de la entidad. */
  clave: string;
  etiqueta: string;
  tipo: 'evento' | 'inactividad' | 'manual';
  entidad: string;
}

/** Lo que una acción recibe al correr. `trx` es la transacción de la app, ya dentro de la empresa. */
export interface ContextoAccion<Trx> {
  trx: Trx;
  orgId: string;
  registro: Registro;
  entidad: string;
  registroId: string;
  regla: { id: string; nombre: string };
  /** Ejecución + paso: si la acción llama afuera, se la pasa al otro lado para que no duplique. */
  claveIdempotencia: string;
  ahora: Date;
}

export interface ResultadoAccion {
  /** Qué hizo, en una línea («Creó la tarea “Llamar”»). */
  resumen: string;
  /** Referencia a lo creado (id de la tarea, del mail): se guardan ids, no copias. */
  ref?: { tabla: string; id: string };
}

export interface DefAccion<Trx = unknown> {
  clave: string;
  etiqueta: string;
  /** Entidades sobre las que puede actuar (vacío: cualquiera). */
  entidades?: string[];
  params: CampoParam[];
  /** Qué haría, sin hacerlo: lo usa la simulación. */
  describir(params: Record<string, unknown>, registro: Registro): string;
  correr(ctx: ContextoAccion<Trx>, params: Record<string, unknown>): Promise<ResultadoAccion>;
}

export interface Plantilla {
  clave: string;
  nombre: string;
  descripcion: string;
  definicion: DefinicionRegla;
}

export interface Catalogo<Trx = unknown> {
  entidades: DefEntidad[];
  disparadores: DefDisparador[];
  acciones: DefAccion<Trx>[];
  plantillas?: Plantilla[];
}

// ─── Adaptador de datos ───

export interface Cupos {
  /** null: sin límite. */
  reglasActivas: number | null;
  ejecucionesPorMes: number | null;
}

export interface HorarioHabil {
  zona: string;
  /** 0 domingo … 6 sábado. */
  dias: number[];
  desde: number;
  hasta: number;
}

export interface Adaptador<Trx> {
  /** Abre una transacción dentro de la empresa (en Trebol, `withOrg` con su RLS). */
  enEmpresa<T>(orgId: string, fn: (trx: Trx) => Promise<T>): Promise<T>;
  /** El registro como lo ven las condiciones; null si ya no existe. */
  leerRegistro(trx: Trx, entidad: string, id: string): Promise<Registro | null>;
  /** Registros sin movimiento desde antes de `corte`, con la fecha desde la que están quietos. */
  inactivos(trx: Trx, entidad: string, corte: Date): Promise<Array<{ id: string; desde: Date }>>;
  cupos(trx: Trx, orgId: string): Promise<Cupos>;
  horario(trx: Trx, orgId: string): Promise<HorarioHabil>;
}

// ─── Registro ───

export interface TrazaCondicion {
  campo: string;
  op: Operador;
  valor: unknown;
  actual: unknown;
  ok: boolean;
}
