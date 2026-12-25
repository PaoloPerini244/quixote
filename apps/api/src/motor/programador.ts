import type { Motor } from '@paoloperini/motor';
import { consumo } from '@quixote/shared';
import { sql } from 'kysely';
import { withTenant, type Db } from '../db/index.js';
import { HORARIO_CUENTA } from './adaptador.js';

const HORA_MS = 3_600_000;

/** Día de la semana (0 domingo), hora y fecha (AAAA-MM-DD) en la zona de la cuenta. */
export function enZona(ahora: Date, zona = HORARIO_CUENTA.zona) {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zona,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    })
      .formatToParts(ahora)
      .map((p) => [p.type, p.value]),
  );
  const dias = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    dia: dias.indexOf(partes.weekday ?? ''),
    hora: Number(partes.hour),
    fecha: `${partes.year}-${partes.month}-${partes.day}`,
  };
}

/** Lunes y viernes (AAAA-MM-DD) de la semana de una fecha local. */
export function semanaDe(fecha: string, dia: number): { lunes: string; viernes: string } {
  const d = new Date(`${fecha}T12:00:00Z`);
  const lunes = new Date(d.getTime() - ((dia + 6) % 7) * 24 * HORA_MS);
  const viernes = new Date(lunes.getTime() + 4 * 24 * HORA_MS);
  return { lunes: lunes.toISOString().slice(0, 10), viernes: viernes.toISOString().slice(0, 10) };
}

/**
 * Los disparadores que no son eventos (⚙️ Motor de reglas › «Disparadores que no son eventos»): el
 * programador revisa cada hora y los convierte en eventos de la bandeja de salida. Cada uno lleva su
 * clave única, así revisar dos veces no lo duplica:
 *
 * - **Umbral:** proyecto al 80 % y al 100 % de sus horas presupuestadas (una vez por proyecto).
 * - **Tiempo:** viernes desde las 17 h (hora de la cuenta), quien no cargó horas en la semana.
 * - **Cronómetro olvidado:** prendido hace más de 10 h (una vez por arranque del cronómetro).
 */
export function createProgramador(db: Db, motor: Motor<Db>, reloj: () => Date = () => new Date()) {
  async function revisarCuenta(trx: Db, tenantId: string, ahora: Date): Promise<number> {
    let n = 0;
    const emitir = async (tipo: string, entidad: string, registroId: string, clave: string) => {
      if (
        await motor.emitir(trx, { orgId: tenantId, tipo, entidad, registroId, claveUnica: clave })
      )
        n++;
    };

    const proyectos = await trx
      .selectFrom('proyectos as p')
      .leftJoin('horas as h', (j) =>
        j.onRef('h.proyecto_id', '=', 'p.id').on('h.estado', '<>', 'rechazada'),
      )
      .select([
        'p.id',
        'p.presupuesto_horas',
        sql<number>`coalesce(sum(h.minutos), 0)::int`.as('min'),
      ])
      .where('p.estado', '=', 'activo')
      .where('p.presupuesto_horas', '>', 0)
      .groupBy(['p.id', 'p.presupuesto_horas'])
      .execute();
    for (const p of proyectos) {
      const pct = consumo(p.min / 60, p.presupuesto_horas) ?? 0;
      if (pct >= 0.8) await emitir('proyecto.consumo_80', 'proyecto', p.id, `consumo80:${p.id}`);
      if (pct >= 1) await emitir('proyecto.consumo_100', 'proyecto', p.id, `consumo100:${p.id}`);
    }

    const local = enZona(ahora);
    if (local.dia === 5 && local.hora >= 17) {
      const { lunes, viernes } = semanaDe(local.fecha, local.dia);
      const sinHoras = await trx
        .selectFrom('usuarios as u')
        .select('u.id')
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('proyecto_miembros as m')
              .innerJoin('proyectos as p', 'p.id', 'm.proyecto_id')
              .select(sql`1`.as('x'))
              .whereRef('m.usuario_id', '=', 'u.id')
              .where('p.estado', '=', 'activo'),
          ),
        )
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('horas as h')
                .select(sql`1`.as('x'))
                .whereRef('h.usuario_id', '=', 'u.id')
                .where('h.fecha', '>=', lunes)
                .where('h.fecha', '<=', viernes),
            ),
          ),
        )
        .execute();
      for (const u of sinHoras)
        await emitir('horas.semana_vacia', 'persona', u.id, `semana:${u.id}:${lunes}`);
    }

    const olvidados = await trx
      .selectFrom('cronometros')
      .select(['usuario_id', 'iniciado_el'])
      .where('iniciado_el', '<', new Date(ahora.getTime() - 10 * HORA_MS))
      .execute();
    for (const c of olvidados)
      await emitir(
        'cronometro.olvidado',
        'persona',
        c.usuario_id,
        `crono:${c.usuario_id}:${new Date(c.iniciado_el).toISOString()}`,
      );
    return n;
  }

  return {
    /** Revisa todas las cuentas, cada una en su transacción (una que falla no frena a las demás). */
    async revisar(): Promise<number> {
      const ahora = reloj();
      const cuentas = await db.selectFrom('tenants').select('id').execute();
      let total = 0;
      const fallas: unknown[] = [];
      for (const c of cuentas) {
        try {
          total += await withTenant(db, c.id, (trx) => revisarCuenta(trx, c.id, ahora));
        } catch (err) {
          fallas.push(err);
        }
      }
      if (fallas.length) throw new AggregateError(fallas, `Fallaron ${fallas.length} cuenta(s)`);
      return total;
    },
    revisarCuenta: (tenantId: string) =>
      withTenant(db, tenantId, (trx) => revisarCuenta(trx, tenantId, reloj())),
  };
}

export type Programador = ReturnType<typeof createProgramador>;
