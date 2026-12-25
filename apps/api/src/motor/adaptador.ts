import type { Adaptador, Registro } from '@paoloperini/motor';
import { RULE_LIMITS, consumo } from '@quixote/shared';
import { sql } from 'kysely';
import { withTenant, type Db } from '../db/index.js';

const DIA_MS = 86_400_000;
const dias = (desde: Date, ahora: Date) => Math.floor((ahora.getTime() - desde.getTime()) / DIA_MS);

/** Sin acentos y en minúsculas: «Comisión» y «COMISION» cumplen la misma condición. */
export const normalizar = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** Horas cargadas del proyecto (sin las rechazadas) y la última fecha con horas. */
async function horasDe(trx: Db, proyectoId: string) {
  return trx
    .selectFrom('horas')
    .select([
      sql<number>`coalesce(sum(minutos), 0)::int`.as('minutos'),
      sql<Date | null>`max(fecha)::timestamptz`.as('ultima'),
    ])
    .where('proyecto_id', '=', proyectoId)
    .where('estado', '<>', 'rechazada')
    .executeTakeFirstOrThrow();
}

async function proyecto(trx: Db, id: string, ahora: Date): Promise<Registro | null> {
  const p = await trx
    .selectFrom('proyectos as p')
    .innerJoin('clientes as c', 'c.id', 'p.cliente_id')
    .select([
      'p.id',
      'p.nombre',
      'p.estado',
      'p.tipo_facturacion',
      'p.presupuesto_horas',
      'p.lider_id',
      'p.creado_el',
      'c.nombre as cliente',
    ])
    .where('p.id', '=', id)
    .executeTakeFirst();
  if (!p) return null;
  const h = await horasDe(trx, p.id);
  const horas = h.minutos / 60;
  const pct = consumo(horas, p.presupuesto_horas);
  return {
    id: p.id,
    nombre: p.nombre,
    cliente: p.cliente,
    estado: p.estado,
    tipo_facturacion: p.tipo_facturacion,
    presupuesto_horas: p.presupuesto_horas,
    horas_cargadas: Math.round(horas * 10) / 10,
    consumo_pct: pct === null ? null : Math.round(pct * 100),
    lider_id: p.lider_id,
    proyecto_id: p.id,
    dias_sin_horas: dias(h.ultima ?? p.creado_el, ahora),
  };
}

async function hito(trx: Db, id: string): Promise<Registro | null> {
  const h = await trx
    .selectFrom('hitos as h')
    .innerJoin('proyectos as p', 'p.id', 'h.proyecto_id')
    .select(['h.id', 'h.nombre', 'h.monto', 'h.estado', 'h.proyecto_id', 'p.nombre as proyecto'])
    .select('p.lider_id')
    .where('h.id', '=', id)
    .executeTakeFirst();
  return h ? { ...h } : null;
}

async function comprobante(trx: Db, id: string): Promise<Registro | null> {
  const c = await trx
    .selectFrom('comprobantes as x')
    .innerJoin('clientes as c', 'c.id', 'x.cliente_id')
    .select([
      'x.id',
      'x.tipo',
      'x.letra',
      'x.numero',
      'x.estado',
      'x.total',
      'x.proyecto_id',
      'c.nombre as cliente',
    ])
    .where('x.id', '=', id)
    .executeTakeFirst();
  return c ? { ...c } : null;
}

async function gasto(trx: Db, id: string): Promise<Registro | null> {
  const g = await trx
    .selectFrom('gastos')
    .select([
      'id',
      'proveedor',
      'descripcion',
      'categoria',
      'total',
      'estado',
      'proyecto_id',
      'usuario_id',
      'refacturable',
    ])
    .where('id', '=', id)
    .executeTakeFirst();
  return g ? { ...g } : null;
}

async function movimiento(trx: Db, id: string): Promise<Registro | null> {
  const m = await trx
    .selectFrom('movimientos as m')
    .innerJoin('cuentas_fondos as c', 'c.id', 'm.cuenta_id')
    .select(['m.id', 'm.fecha', 'm.descripcion', 'm.importe', 'm.estado', 'c.nombre as cuenta'])
    .where('m.id', '=', id)
    .executeTakeFirst();
  if (!m) return null;
  return {
    ...m,
    descripcion: normalizar(m.descripcion),
    tipo: m.importe < 0 ? 'debito' : 'credito',
  };
}

async function persona(trx: Db, id: string): Promise<Registro | null> {
  const u = await trx
    .selectFrom('usuarios')
    .select(['id', 'nombre', 'email', 'rol'])
    .where('id', '=', id)
    .executeTakeFirst();
  return u ? { ...u, persona_id: u.id } : null;
}

/** Horario de la cuenta: Quixote es para empresas argentinas, de lunes a viernes de 9 a 18. */
export const HORARIO_CUENTA = {
  zona: 'America/Argentina/Buenos_Aires',
  dias: [1, 2, 3, 4, 5],
  desde: 9,
  hasta: 18,
};

/**
 * Cómo ve el motor los datos de Quixote. Cada registro se arma con nombres en castellano y planos
 * (los que usan las condiciones y los textos de los avisos): `consumo_pct`, `dias_sin_horas`…
 */
export function createAdaptador(db: Db, reloj: () => Date = () => new Date()): Adaptador<Db> {
  return {
    enEmpresa: (orgId, fn) => withTenant(db, orgId, fn),

    leerRegistro(trx, entidad, id) {
      switch (entidad) {
        case 'proyecto':
          return proyecto(trx, id, reloj());
        case 'hito':
          return hito(trx, id);
        case 'comprobante':
          return comprobante(trx, id);
        case 'gasto':
          return gasto(trx, id);
        case 'movimiento':
          return movimiento(trx, id);
        case 'persona':
          return persona(trx, id);
        default:
          return Promise.resolve(null);
      }
    },

    /** Inactividad: proyectos activos sin horas cargadas desde antes del corte. */
    async inactivos(trx, entidad, corte) {
      if (entidad !== 'proyecto') return [];
      const rows = await trx
        .selectFrom('proyectos as p')
        .leftJoin('horas as h', (j) =>
          j.onRef('h.proyecto_id', '=', 'p.id').on('h.estado', '<>', 'rechazada'),
        )
        .select(['p.id', sql<Date>`coalesce(max(h.fecha)::timestamptz, p.creado_el)`.as('desde')])
        .where('p.estado', '=', 'activo')
        .groupBy(['p.id', 'p.creado_el'])
        .having(sql<boolean>`coalesce(max(h.fecha)::timestamptz, p.creado_el) < ${corte}`)
        .execute();
      return rows.map((r) => ({ id: r.id, desde: new Date(r.desde) }));
    },

    async cupos(trx, orgId) {
      const t = await trx
        .selectFrom('tenants')
        .select('plan')
        .where('id', '=', orgId)
        .executeTakeFirst();
      const l = RULE_LIMITS[t?.plan ?? 'empresas'];
      return { reglasActivas: l.activeRules, ejecucionesPorMes: l.executionsPerMonth };
    },

    horario: () => Promise.resolve(HORARIO_CUENTA),
  };
}
