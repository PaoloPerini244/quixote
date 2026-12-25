import { z } from 'zod';

/** Planes de Quixote: los mismos de Trebol (decisión 0003); null es sin límite. */
export type PlanCuenta = 'freelancer' | 'empresas';
export const RULE_LIMITS: Record<
  PlanCuenta,
  { activeRules: number | null; executionsPerMonth: number }
> = {
  freelancer: { activeRules: 10, executionsPerMonth: 1000 },
  empresas: { activeRules: null, executionsPerMonth: 20_000 },
};

export const RULE_OPERATORS = [
  'igual',
  'distinto',
  'mayor',
  'mayor_igual',
  'menor',
  'menor_igual',
  'contiene',
  'no_contiene',
  'en',
  'vacio',
  'no_vacio',
] as const;
export type RuleOperator = (typeof RULE_OPERATORS)[number];

export const RULE_OPERATOR_LABELS: Record<RuleOperator, string> = {
  igual: 'es igual a',
  distinto: 'es distinto de',
  mayor: 'es mayor que',
  mayor_igual: 'es mayor o igual que',
  menor: 'es menor que',
  menor_igual: 'es menor o igual que',
  contiene: 'contiene',
  no_contiene: 'no contiene',
  en: 'es uno de',
  vacio: 'está vacío',
  no_vacio: 'no está vacío',
};

const key = z.string().min(1).max(80);
const scalar = z.union([z.string().max(500), z.number(), z.boolean(), z.null()]);

export const ruleConditionSchema = z.object({
  campo: key,
  op: z.enum(RULE_OPERATORS),
  valor: z.union([scalar, z.array(scalar).max(50)]).optional(),
});

const item = z.lazy((): z.ZodType<z.infer<typeof ruleConditionSchema> | RuleConditionGroupShape> =>
  z.union([ruleConditionSchema, ruleConditionGroupSchema]),
);
export type RuleCondition = z.infer<typeof ruleConditionSchema>;

export type RuleConditionGroupShape =
  | { todas: Array<z.infer<typeof ruleConditionSchema> | RuleConditionGroupShape> }
  | { alguna: Array<z.infer<typeof ruleConditionSchema> | RuleConditionGroupShape> };

/** «Todas» (Y) o «alguna» (O), anidables. */
export const ruleConditionGroupSchema: z.ZodType<RuleConditionGroupShape> = z.union([
  z.object({ todas: z.array(item).max(30) }).strict(),
  z.object({ alguna: z.array(item).max(30) }).strict(),
]);

export const ruleTriggerSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('evento'), evento: key }),
  z.object({
    tipo: z.literal('inactividad'),
    entidad: key,
    dias: z.number().int().min(1).max(365),
  }),
  z.object({ tipo: z.literal('manual'), entidad: key }),
]);

const count = z.number().int().min(0).max(10_000).optional();
export const ruleStepSchema = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('accion'),
    accion: key,
    params: z.record(z.string().max(80), scalar),
  }),
  z.object({
    tipo: z.literal('esperar'),
    minutos: count,
    horas: count,
    dias: count,
    habil: z.boolean().optional(),
  }),
]);

/** La regla tal como la arma el constructor (el motor la revisa además contra el catálogo). */
export const ruleDefinitionSchema = z.object({
  disparador: ruleTriggerSchema,
  condiciones: ruleConditionGroupSchema.optional(),
  salida: ruleConditionGroupSchema.optional(),
  pasos: z.array(ruleStepSchema).min(1).max(20),
});
export type RuleDefinition = z.infer<typeof ruleDefinitionSchema>;

export const RULE_STATUSES = ['activa', 'pausada', 'inactiva'] as const;
export type RuleStatus = (typeof RULE_STATUSES)[number];

export const ruleInputSchema = z.object({
  nombre: z.string().trim().min(1, 'Poné un nombre').max(120),
  definicion: ruleDefinitionSchema,
  plantilla: z.string().max(80).optional(),
  /** Al editar: qué pasa con las ejecuciones que están esperando. */
  enCurso: z.enum(['seguir', 'cancelar']).optional(),
});
export type RuleInput = z.infer<typeof ruleInputSchema>;

export const ruleStatusSchema = z.object({ estado: z.enum(RULE_STATUSES) });
export const ruleSimulationSchema = z.object({
  definicion: ruleDefinitionSchema,
  registroId: z.string().min(1).max(100).optional(),
});
export const ruleManualRunSchema = z.object({
  registroIds: z.array(z.string().min(1).max(100)).min(1).max(100),
});

export const EXECUTION_STATUSES = [
  'pendiente',
  'corriendo',
  'esperando',
  'reintentando',
  'completada',
  'fallida',
  'cancelada',
  'salteada',
] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

export const EXECUTION_STATUS_LABELS: Record<ExecutionStatus, string> = {
  pendiente: 'Pendiente',
  corriendo: 'Corriendo',
  esperando: 'Esperando',
  reintentando: 'Reintentando',
  completada: 'Completada',
  fallida: 'Fallida',
  cancelada: 'Cancelada',
  salteada: 'Salteada',
};

/** Un aviso en la app: lo deja una regla (acción «avisar») para una persona de la cuenta. */
export interface Aviso {
  id: string;
  titulo: string;
  detalle: string | null;
  enlace: string | null;
  leido: boolean;
  creadoEl: string;
}

/** Lo que una regla le sugiere a un movimiento bancario (comisión, impuesto): lo confirma una persona. */
export interface SugerenciaMovimiento {
  proveedor: string;
  descripcion: string;
  categoria: string;
  regla: string;
}
