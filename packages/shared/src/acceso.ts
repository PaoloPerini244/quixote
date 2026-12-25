import { z } from 'zod';

/** Los 8 roles del plan Empresas (🧭 Guía › Roles). En Freelancers hay un solo usuario: el Dueño. */
export const ROLES = [
  'duenio',
  'administrador',
  'finanzas',
  'lider',
  'miembro',
  'compras',
  'contador',
  'lectura',
] as const;
export const rolSchema = z.enum(ROLES);
export type Rol = z.infer<typeof rolSchema>;

export const ROL_NOMBRE: Record<Rol, string> = {
  duenio: 'Dueño',
  administrador: 'Administrador',
  finanzas: 'Administración y finanzas',
  lider: 'Líder de proyecto',
  miembro: 'Miembro del equipo',
  compras: 'Compras',
  contador: 'Contador externo',
  lectura: 'Solo lectura',
};

/** Módulos del ERP: cada uno se ve, se edita o no aparece según el rol. */
export const MODULOS = [
  'clientes',
  'proyectos',
  'horas',
  'facturacion',
  'cobranzas',
  'gastos',
  'finanzas',
  'compras',
  'reportes',
  'equipo',
  'configuracion',
  'cuenta',
] as const;
export type Modulo = (typeof MODULOS)[number];
export type Acceso = 'ver' | 'editar';
export type Permisos = Partial<Record<Modulo, Acceso>>;

function editarTodoMenos(...fuera: Modulo[]): Permisos {
  return Object.fromEntries(MODULOS.filter((m) => !fuera.includes(m)).map((m) => [m, 'editar']));
}

/**
 * Qué puede hacer cada rol. El líder y el miembro ven solo lo suyo dentro de cada módulo: ese
 * filtro fino llega con cada módulo; acá se decide si el módulo aparece y si se puede editar.
 */
export const PERMISOS: Record<Rol, Permisos> = {
  duenio: editarTodoMenos(),
  administrador: editarTodoMenos('cuenta'),
  finanzas: {
    clientes: 'editar',
    proyectos: 'ver',
    horas: 'ver',
    facturacion: 'editar',
    cobranzas: 'editar',
    gastos: 'editar',
    finanzas: 'editar',
    compras: 'editar',
    reportes: 'ver',
  },
  lider: {
    clientes: 'ver',
    proyectos: 'editar',
    horas: 'editar',
    gastos: 'editar',
    reportes: 'ver',
  },
  miembro: { proyectos: 'ver', horas: 'editar', gastos: 'editar' },
  compras: { compras: 'editar', gastos: 'ver' },
  contador: { facturacion: 'ver', gastos: 'ver', reportes: 'ver' },
  lectura: { reportes: 'ver' },
};

/** true si el rol alcanza el acceso pedido (editar incluye ver). */
export function puede(rol: Rol, modulo: Modulo, acceso: Acceso = 'ver'): boolean {
  const tiene = PERMISOS[rol][modulo];
  return tiene === 'editar' || (tiene === 'ver' && acceso === 'ver');
}

/** Días que dura una invitación (y la cuenta de ejemplo que se crea con ella). */
export const DIAS_DEMO = 7;
/** Pedidos de acceso por IP en 24 horas. */
export const PEDIDOS_POR_DIA = 3;

export const pedidoAccesoSchema = z.object({
  nombre: z.string().trim().min(2).max(80),
  email: z.string().trim().pipe(z.email().max(160)),
  empresa: z.string().trim().max(120).optional(),
  mensaje: z.string().trim().max(1000).optional(),
  turnstileToken: z.string().min(1).max(2048),
});
export type PedidoAcceso = z.infer<typeof pedidoAccesoSchema>;

export const sesionSchema = z.object({
  usuario: z.object({ id: z.uuid(), nombre: z.string(), email: z.string(), rol: rolSchema }),
  /** Con «ver como», el usuario de ejemplo con ese rol; si no, el mismo. */
  viendoComo: z.object({ id: z.uuid(), nombre: z.string(), rol: rolSchema }),
  cuenta: z.object({ id: z.uuid(), nombre: z.string(), plan: z.enum(['freelancer', 'empresas']) }),
  venceEl: z.string(),
  permisos: z.record(z.string(), z.enum(['ver', 'editar'])),
});
export type Sesion = z.infer<typeof sesionSchema>;

export const estadoPedidoSchema = z.enum(['pendiente', 'aprobado', 'rechazado']);
export type EstadoPedido = z.infer<typeof estadoPedidoSchema>;

export const pedidoAdminSchema = z.object({
  id: z.uuid(),
  nombre: z.string(),
  email: z.string(),
  empresa: z.string().nullable(),
  mensaje: z.string().nullable(),
  estado: estadoPedidoSchema,
  creadoEl: z.string(),
  invitacion: z
    .object({
      id: z.uuid(),
      venceEl: z.string(),
      usadaEl: z.string().nullable(),
      revocadaEl: z.string().nullable(),
    })
    .nullable(),
});
export type PedidoAdmin = z.infer<typeof pedidoAdminSchema>;

export const miembroEquipoSchema = z.object({
  id: z.uuid(),
  nombre: z.string(),
  email: z.string(),
  rol: rolSchema,
});
export type MiembroEquipo = z.infer<typeof miembroEquipoSchema>;
