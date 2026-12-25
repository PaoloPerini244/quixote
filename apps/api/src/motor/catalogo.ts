import {
  FallaPermanente,
  leerCampo,
  type Catalogo,
  type CampoEntidad,
  type DefAccion,
  type Plantilla,
  type Registro,
} from '@paoloperini/motor';
import {
  CATEGORIAS_GASTO,
  CATEGORIA_GASTO_NOMBRE,
  TIPOS_FACTURACION,
  type Rol,
} from '@quixote/shared';
import { sql } from 'kysely';
import type { Db } from '../db/index.js';
import type { Mailer } from '../mail.js';

/**
 * El catálogo de Quixote (⚡ Automatizaciones e IA): qué entidades ven las reglas, qué eventos las
 * disparan, qué acciones pueden hacer y las plantillas listas para activar. El núcleo del motor no
 * sabe nada de esto. Principio: las reglas avisan, sugieren y arman borradores; emitir, cobrar y
 * conciliar lo confirma siempre una persona.
 */

const texto = (clave: string, etiqueta: string): CampoEntidad => ({
  clave,
  etiqueta,
  tipo: 'texto',
});
const numero = (clave: string, etiqueta: string): CampoEntidad => ({
  clave,
  etiqueta,
  tipo: 'numero',
});
const opcion = (clave: string, etiqueta: string, valores: string[]): CampoEntidad => ({
  clave,
  etiqueta,
  tipo: 'opcion',
  opciones: valores.map((v) => ({ valor: v, etiqueta: v })),
});

/** Un parámetro o campo como texto (los objetos no se muestran). */
const txt = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';

/** `{nombre}` en un texto se reemplaza por ese campo del registro. */
export function rellenar(plantilla: string, registro: Registro): string {
  return plantilla.replace(/\{([a-z_.]+)\}/g, (_m, campo: string) => {
    const v = leerCampo(registro, campo);
    return txt(v) || '—';
  });
}

const escaparHtml = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const RUTA: Record<string, (r: Registro) => string | null> = {
  proyecto: (r) => `/app/proyectos/${String(r.id)}`,
  hito: (r) => `/app/proyectos/${String(r.proyecto_id)}`,
  comprobante: (r) => `/app/facturacion/${String(r.id)}`,
  gasto: () => '/app/gastos',
  movimiento: () => '/app/finanzas',
  persona: () => '/app/horas',
};

const DESTINOS = [
  { valor: 'responsable', etiqueta: 'La persona del registro' },
  { valor: 'lider', etiqueta: 'El líder del proyecto' },
  { valor: 'duenios', etiqueta: 'Los dueños' },
  { valor: 'administracion', etiqueta: 'Administración' },
];
const ROLES_DESTINO: Record<string, Rol[]> = {
  duenios: ['duenio'],
  administracion: ['duenio', 'administrador'],
};

/** A quién va un aviso. Sin líder, el aviso del líder va a los dueños (nunca se pierde). */
async function destinatarios(trx: Db, destino: string, r: Registro): Promise<string[]> {
  const uno = destino === 'lider' ? r.lider_id : (r.persona_id ?? r.usuario_id ?? r.lider_id);
  if ((destino === 'lider' || destino === 'responsable') && typeof uno === 'string') return [uno];
  const roles = ROLES_DESTINO[destino] ?? ['duenio'];
  const rows = await trx.selectFrom('usuarios').select('id').where('rol', 'in', roles).execute();
  return rows.map((u) => u.id);
}

export interface DepsCatalogo {
  /** Sin mailer, «enviar mail» falla sin reintentar («mail sin configurar»). */
  mailer: Mailer | null;
  /** Arma el borrador de factura de un hito cumplido (facturación P3); devuelve su id. */
  borradorHito: ((tenantId: string, hitoId: string) => Promise<string | null>) | null;
}

function acciones(deps: DepsCatalogo): DefAccion<Db>[] {
  return [
    {
      clave: 'avisar',
      etiqueta: 'Avisar en la app',
      params: [
        {
          clave: 'destino',
          etiqueta: 'A quién',
          tipo: 'opcion',
          requerido: true,
          opciones: DESTINOS,
        },
        { clave: 'titulo', etiqueta: 'Título', tipo: 'texto', requerido: true },
        { clave: 'detalle', etiqueta: 'Detalle', tipo: 'texto_largo' },
      ],
      describir: (p, r) =>
        `Avisaría a ${DESTINOS.find((d) => d.valor === p.destino)?.etiqueta.toLowerCase() ?? '—'}: «${rellenar(txt(p.titulo), r)}»`,
      async correr(ctx, p) {
        const ids = await destinatarios(ctx.trx, String(p.destino), ctx.registro);
        if (!ids.length) throw new FallaPermanente('No hay a quién avisar');
        const enlace = RUTA[ctx.entidad]?.(ctx.registro) ?? null;
        const ejecucion = ctx.claveIdempotencia.split(':')[0] ?? null;
        await ctx.trx
          .insertInto('avisos')
          .values(
            ids.map((usuario_id) => ({
              tenant_id: ctx.orgId,
              usuario_id,
              titulo: rellenar(txt(p.titulo), ctx.registro),
              detalle: txt(p.detalle) ? rellenar(txt(p.detalle), ctx.registro) : null,
              enlace,
              ejecucion_id: ejecucion,
            })),
          )
          .execute();
        return { resumen: `Avisó a ${ids.length} persona${ids.length === 1 ? '' : 's'}` };
      },
    },
    {
      clave: 'enviar_mail',
      etiqueta: 'Enviar mail a los dueños',
      params: [
        { clave: 'asunto', etiqueta: 'Asunto', tipo: 'texto', requerido: true },
        { clave: 'cuerpo', etiqueta: 'Texto', tipo: 'texto_largo', requerido: true },
      ],
      describir: (p, r) => `Mandaría el mail «${rellenar(txt(p.asunto), r)}» a los dueños`,
      async correr(ctx, p) {
        if (!deps.mailer) throw new FallaPermanente('Mail sin configurar');
        const duenios = await ctx.trx
          .selectFrom('usuarios')
          .select('email')
          .where('rol', '=', 'duenio')
          .execute();
        if (!duenios.length) throw new FallaPermanente('La cuenta no tiene dueño');
        // En la demo el mail va siempre al dueño de la cuenta, nunca a un cliente de ejemplo.
        const asunto = rellenar(txt(p.asunto), ctx.registro);
        const cuerpo = rellenar(txt(p.cuerpo), ctx.registro);
        for (const d of duenios)
          await deps.mailer.enviar({
            to: d.email,
            subject: asunto,
            text: cuerpo,
            html: `<p>${escaparHtml(cuerpo).replaceAll('\n', '<br>')}</p>`,
          });
        return { resumen: `Mandó un mail a ${duenios.length} dueño(s)` };
      },
    },
    {
      clave: 'crear_tarea',
      etiqueta: 'Crear tarea en el proyecto',
      entidades: ['proyecto', 'hito'],
      params: [{ clave: 'nombre', etiqueta: 'Tarea', tipo: 'texto', requerido: true }],
      describir: (p, r) => `Crearía la tarea «${rellenar(txt(p.nombre), r)}»`,
      async correr(ctx, p) {
        const proyectoId = String(ctx.registro.proyecto_id);
        const nombre = rellenar(txt(p.nombre), ctx.registro);
        const t = await ctx.trx
          .insertInto('tareas')
          .values({
            tenant_id: ctx.orgId,
            proyecto_id: proyectoId,
            nombre,
            horas_estimadas: null,
            orden: sql<number>`(select coalesce(max(orden), 0) + 1 from tareas where proyecto_id = ${proyectoId})`,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return { resumen: `Creó la tarea «${nombre}»`, ref: { tabla: 'tareas', id: t.id } };
      },
    },
    {
      clave: 'borrador_hito',
      etiqueta: 'Armar el borrador de factura del hito',
      entidades: ['hito'],
      params: [],
      describir: (_p, r) => `Armaría el borrador de factura del hito «${String(r.nombre)}»`,
      async correr(ctx) {
        if (!deps.borradorHito) throw new FallaPermanente('Facturación sin configurar');
        if (ctx.registro.estado !== 'cumplido')
          return { resumen: 'El hito ya no está cumplido: no hizo nada' };
        const id = await deps.borradorHito(ctx.orgId, ctx.registroId);
        if (!id) throw new FallaPermanente('No hay un talonario activo para facturar');
        return { resumen: 'Armó el borrador de factura', ref: { tabla: 'comprobantes', id } };
      },
    },
    {
      clave: 'sugerir_gasto',
      etiqueta: 'Sugerir gasto bancario',
      entidades: ['movimiento'],
      params: [
        { clave: 'proveedor', etiqueta: 'Proveedor', tipo: 'texto', requerido: true },
        { clave: 'descripcion', etiqueta: 'Descripción', tipo: 'texto', requerido: true },
        {
          clave: 'categoria',
          etiqueta: 'Categoría',
          tipo: 'opcion',
          requerido: true,
          opciones: CATEGORIAS_GASTO.map((c) => ({
            valor: c,
            etiqueta: CATEGORIA_GASTO_NOMBRE[c],
          })),
        },
      ],
      describir: (p) => `Sugeriría el gasto «${txt(p.descripcion)}» (${txt(p.proveedor)})`,
      async correr(ctx, p) {
        const sugerencia = {
          proveedor: rellenar(txt(p.proveedor), ctx.registro),
          descripcion: rellenar(txt(p.descripcion), ctx.registro),
          categoria: txt(p.categoria),
          regla: ctx.regla.nombre,
        };
        const r = await ctx.trx
          .updateTable('movimientos')
          .set({ sugerencia: JSON.stringify(sugerencia) })
          .where('id', '=', ctx.registroId)
          .where('estado', '=', 'pendiente')
          .executeTakeFirst();
        return {
          resumen: r.numUpdatedRows
            ? `Sugirió «${sugerencia.descripcion}»`
            : 'El movimiento ya estaba resuelto: no hizo nada',
        };
      },
    },
  ];
}

const avisar = (destino: string, titulo: string, detalle?: string) => ({
  tipo: 'accion' as const,
  accion: 'avisar',
  params: { destino, titulo, ...(detalle ? { detalle } : {}) },
});

export const PLANTILLAS: Plantilla[] = [
  {
    clave: 'consumo_80',
    nombre: 'Proyecto al 80 % del presupuesto',
    descripcion: 'Avisa al líder cuando las horas cargadas llegan al 80 % de las presupuestadas.',
    definicion: {
      disparador: { tipo: 'evento', evento: 'proyecto.consumo_80' },
      pasos: [
        avisar(
          'lider',
          '{nombre} llegó al {consumo_pct} % del presupuesto',
          '{horas_cargadas} h cargadas de {presupuesto_horas} h. Revisá el alcance con el cliente.',
        ),
      ],
    },
  },
  {
    clave: 'consumo_100',
    nombre: 'Proyecto al 100 % del presupuesto',
    descripcion: 'Avisa a los dueños cuando un proyecto consume todo su presupuesto de horas.',
    definicion: {
      disparador: { tipo: 'evento', evento: 'proyecto.consumo_100' },
      pasos: [avisar('duenios', '{nombre} pasó su presupuesto ({consumo_pct} %)')],
    },
  },
  {
    clave: 'horas_enviadas',
    nombre: 'Horas enviadas → aviso al líder',
    descripcion:
      'Cuando alguien envía sus horas, el líder del proyecto recibe el aviso para aprobarlas.',
    definicion: {
      disparador: { tipo: 'evento', evento: 'horas.enviadas' },
      pasos: [avisar('lider', 'Hay horas para aprobar en {nombre}')],
    },
  },
  {
    clave: 'semana_sin_horas',
    nombre: 'Viernes 17 h sin horas de la semana',
    descripcion: 'Recuerda cargar las horas a quien no cargó nada en la semana.',
    definicion: {
      disparador: { tipo: 'evento', evento: 'horas.semana_vacia' },
      pasos: [avisar('responsable', 'No cargaste horas esta semana', 'Cargalas antes del lunes.')],
    },
  },
  {
    clave: 'cronometro_olvidado',
    nombre: 'Cronómetro prendido más de 10 h',
    descripcion: 'Avisa a la persona que dejó el cronómetro corriendo.',
    definicion: {
      disparador: { tipo: 'evento', evento: 'cronometro.olvidado' },
      pasos: [avisar('responsable', 'Tu cronómetro lleva más de 10 h prendido')],
    },
  },
  {
    clave: 'proyecto_quieto',
    nombre: 'Proyecto activo 7 días sin horas',
    descripcion: 'Avisa al líder cuando un proyecto activo pasa una semana sin horas cargadas.',
    definicion: {
      disparador: { tipo: 'inactividad', entidad: 'proyecto', dias: 7 },
      pasos: [avisar('lider', '{nombre} lleva {dias_sin_horas} días sin horas')],
    },
  },
  {
    clave: 'hito_cumplido',
    nombre: 'Hito cumplido → borrador de factura',
    descripcion: 'Arma el borrador de factura del hito; emitirlo lo confirma una persona.',
    definicion: {
      disparador: { tipo: 'evento', evento: 'hito.cumplido' },
      pasos: [
        { tipo: 'accion', accion: 'borrador_hito', params: {} },
        avisar('administracion', 'Borrador listo: hito «{nombre}» de {proyecto}'),
      ],
    },
  },
  {
    clave: 'gasto_grande',
    nombre: 'Gasto mayor a $ 500.000 → aprobación',
    descripcion: 'Avisa a Administración que hay un gasto grande para revisar.',
    definicion: {
      disparador: { tipo: 'evento', evento: 'gasto.cargado' },
      condiciones: {
        todas: [
          { campo: 'total', op: 'mayor', valor: 500000 },
          { campo: 'estado', op: 'igual', valor: 'pendiente' },
        ],
      },
      pasos: [avisar('administracion', 'Gasto para aprobar: {proveedor} por $ {total}')],
    },
  },
  {
    clave: 'comision_bancaria',
    nombre: 'Comisión bancaria → gasto sugerido',
    descripcion: 'Los débitos que dicen «comisión» quedan con el gasto bancario sugerido.',
    definicion: {
      disparador: { tipo: 'evento', evento: 'movimiento.importado' },
      condiciones: {
        todas: [
          { campo: 'tipo', op: 'igual', valor: 'debito' },
          { campo: 'descripcion', op: 'contiene', valor: 'comision' },
        ],
      },
      pasos: [
        {
          tipo: 'accion',
          accion: 'sugerir_gasto',
          params: {
            proveedor: '{cuenta}',
            descripcion: 'Comisión bancaria',
            categoria: 'servicios',
          },
        },
      ],
    },
  },
  {
    clave: 'impuesto_debitos_creditos',
    nombre: 'Impuesto a los débitos y créditos → gasto sugerido',
    descripcion: 'Los débitos del impuesto (ley 25.413) quedan con el gasto sugerido.',
    definicion: {
      disparador: { tipo: 'evento', evento: 'movimiento.importado' },
      condiciones: {
        todas: [
          { campo: 'tipo', op: 'igual', valor: 'debito' },
          {
            alguna: [
              { campo: 'descripcion', op: 'contiene', valor: 'imp deb' },
              { campo: 'descripcion', op: 'contiene', valor: 'debitos y creditos' },
              { campo: 'descripcion', op: 'contiene', valor: '25413' },
            ],
          },
        ],
      },
      pasos: [
        {
          tipo: 'accion',
          accion: 'sugerir_gasto',
          params: {
            proveedor: 'ARCA',
            descripcion: 'Impuesto a los débitos y créditos',
            categoria: 'otros',
          },
        },
      ],
    },
  },
];

export function crearCatalogoQuixote(deps: DepsCatalogo): Catalogo<Db> {
  const evento = (clave: string, etiqueta: string, entidad: string) => ({
    clave,
    etiqueta,
    tipo: 'evento' as const,
    entidad,
  });
  return {
    entidades: [
      {
        clave: 'proyecto',
        etiqueta: 'Proyecto',
        campos: [
          texto('nombre', 'Nombre'),
          texto('cliente', 'Cliente'),
          opcion('estado', 'Estado', ['activo', 'pausado', 'terminado']),
          opcion('tipo_facturacion', 'Facturación', [...TIPOS_FACTURACION]),
          numero('presupuesto_horas', 'Horas presupuestadas'),
          numero('horas_cargadas', 'Horas cargadas'),
          numero('consumo_pct', 'Consumo (%)'),
          numero('dias_sin_horas', 'Días sin horas'),
        ],
      },
      {
        clave: 'hito',
        etiqueta: 'Hito',
        campos: [
          texto('nombre', 'Nombre'),
          texto('proyecto', 'Proyecto'),
          numero('monto', 'Monto'),
        ],
      },
      {
        clave: 'comprobante',
        etiqueta: 'Comprobante',
        campos: [
          opcion('tipo', 'Tipo', ['factura', 'nota_credito', 'nota_debito']),
          opcion('letra', 'Letra', ['A', 'B', 'C', 'E']),
          texto('cliente', 'Cliente'),
          numero('total', 'Total'),
        ],
      },
      {
        clave: 'gasto',
        etiqueta: 'Gasto',
        campos: [
          texto('proveedor', 'Proveedor'),
          texto('descripcion', 'Descripción'),
          opcion('categoria', 'Categoría', [...CATEGORIAS_GASTO]),
          numero('total', 'Total'),
          opcion('estado', 'Estado', ['pendiente', 'aprobado', 'rechazado']),
        ],
      },
      {
        clave: 'movimiento',
        etiqueta: 'Movimiento bancario',
        campos: [
          texto('descripcion', 'Descripción (sin acentos)'),
          numero('importe', 'Importe'),
          opcion('tipo', 'Tipo', ['debito', 'credito']),
          texto('cuenta', 'Cuenta'),
        ],
      },
      {
        clave: 'persona',
        etiqueta: 'Persona',
        campos: [texto('nombre', 'Nombre'), texto('rol', 'Rol')],
      },
    ],
    disparadores: [
      evento('proyecto.creado', 'Proyecto creado', 'proyecto'),
      evento('horas.enviadas', 'Horas enviadas', 'proyecto'),
      evento('proyecto.consumo_80', 'Proyecto al 80 % del presupuesto', 'proyecto'),
      evento('proyecto.consumo_100', 'Proyecto al 100 % del presupuesto', 'proyecto'),
      evento('hito.cumplido', 'Hito cumplido', 'hito'),
      evento('comprobante.emitido', 'Comprobante emitido', 'comprobante'),
      evento('gasto.cargado', 'Gasto cargado', 'gasto'),
      evento('movimiento.importado', 'Movimiento bancario nuevo', 'movimiento'),
      evento('horas.semana_vacia', 'Viernes 17 h sin horas de la semana', 'persona'),
      evento('cronometro.olvidado', 'Cronómetro prendido más de 10 h', 'persona'),
      {
        clave: 'proyecto',
        etiqueta: 'Proyecto sin horas',
        tipo: 'inactividad',
        entidad: 'proyecto',
      },
      {
        clave: 'proyecto',
        etiqueta: 'A mano sobre proyectos',
        tipo: 'manual',
        entidad: 'proyecto',
      },
      {
        clave: 'movimiento',
        etiqueta: 'A mano sobre movimientos',
        tipo: 'manual',
        entidad: 'movimiento',
      },
    ],
    acciones: acciones(deps),
    plantillas: PLANTILLAS,
  };
}
