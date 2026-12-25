import { sql, type ColumnType, type Generated, type Kysely } from 'kysely';
import { evaluar } from './condiciones.js';
import { correrPasos, type Bitacora } from './pasos.js';
import type {
  Adaptador,
  Cadena,
  Catalogo,
  DefinicionRegla,
  EstadoEjecucion,
  EstadoRegla,
  NuevoEvento,
  Registro,
  TrazaCondicion,
} from './tipos.js';
import { entidadDe, validarRegla } from './validar.js';

type Creado = ColumnType<Date, never, never>;
type Json<T> = ColumnType<T, string, string>;

/** Las tablas del motor tal como las crea `migracionMotor`. */
export interface TablasMotor {
  rules: {
    id: Generated<string>;
    org_id: string;
    name: string;
    status: ColumnType<EstadoRegla, EstadoRegla | undefined, EstadoRegla>;
    trigger_key: string;
    current_version: ColumnType<number, number | undefined, number>;
    template_key: string | null;
    created_by: string | null;
    updated_by: string | null;
    created_at: Creado;
    updated_at: ColumnType<Date, Date | undefined, Date>;
  };
  rule_versions: {
    id: Generated<string>;
    org_id: string;
    rule_id: string;
    version: number;
    definition: Json<DefinicionRegla>;
    created_by: string | null;
    created_at: Creado;
  };
  outbox_events: {
    id: Generated<string>;
    org_id: string;
    type: string;
    entity: string;
    record_id: string;
    rule_id: string | null;
    data: Json<Record<string, unknown>>;
    dedupe_key: string | null;
    chain: ColumnType<Cadena | null, never, never>;
    created_at: Creado;
    dispatched_at: Date | null;
  };
  executions: {
    id: Generated<string>;
    org_id: string;
    rule_id: string;
    rule_version: number;
    event_id: string | null;
    entity: string;
    record_id: string;
    status: EstadoEjecucion;
    next_step: ColumnType<number, number | undefined, number>;
    attempts: ColumnType<number, number | undefined, number>;
    wake_at: Date | null;
    conditions: Json<TrazaCondicion[]>;
    chain_depth: ColumnType<number, number | undefined, number>;
    error: string | null;
    created_at: Creado;
    updated_at: ColumnType<Date, Date | undefined, Date>;
    finished_at: Date | null;
  };
  execution_steps: {
    id: Generated<string>;
    org_id: string;
    execution_id: string;
    step_index: number;
    kind: string;
    status: Bitacora['estado'];
    summary: string | null;
    ref_table: string | null;
    ref_id: string | null;
    error: string | null;
    attempts: ColumnType<number, number | undefined, number>;
    duration_ms: number;
    created_at: Creado;
    updated_at: ColumnType<Date, Date | undefined, Date>;
  };
}

/** Una conexión o transacción de Kysely de la app: el motor no conoce sus tablas. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Conexion = Kysely<any>;

/** Error con código para que la app lo traduzca a su respuesta HTTP. */
export class ErrorMotor extends Error {
  constructor(
    readonly codigo: 'regla_invalida' | 'limite_reglas' | 'no_existe',
    message: string,
    readonly detalles: string[] = [],
  ) {
    super(message);
    this.name = 'ErrorMotor';
  }
}

export interface OpcionesMotor<Trx extends Conexion> {
  /** Conexión sin empresa: solo para pedir los ids pendientes (funciones `motor_*`). */
  db: Conexion;
  catalogo: Catalogo<Trx>;
  adaptador: Adaptador<Trx>;
  reloj?: () => Date;
  azar?: () => number;
  /** Tope de cadena (decisión 0009): un evento a esta profundidad ya no dispara reglas. */
  maxProfundidad?: number;
  /** Freno por registro (decisión 0009): veces por hora que una regla corre sobre el mismo registro. */
  maxPorRegistroHora?: number;
}

export interface Pendiente {
  id: string;
  orgId: string;
}

const ABIERTOS: EstadoEjecucion[] = ['pendiente', 'corriendo', 'esperando', 'reintentando'];
const TERMINALES: EstadoEjecucion[] = ['completada', 'fallida', 'cancelada', 'salteada'];

export function claveDisparador(def: DefinicionRegla): string {
  const d = def.disparador;
  return d.tipo === 'evento' ? d.evento : `${d.tipo}:${d.entidad}`;
}

function describirEspera(p: { minutos?: number; horas?: number; dias?: number; habil?: boolean }) {
  const partes = [
    p.dias ? `${String(p.dias)} día${p.dias === 1 ? '' : 's'}` : '',
    p.horas ? `${String(p.horas)} h` : '',
    p.minutos ? `${String(p.minutos)} min` : '',
  ].filter(Boolean);
  return `Esperar ${partes.join(' ')}${p.habil ? ' (y seguir en horario hábil)' : ''}`;
}

export function createMotor<Trx extends Conexion>(o: OpcionesMotor<Trx>) {
  const { catalogo, adaptador } = o;
  const reloj = o.reloj ?? (() => new Date());
  const maxProfundidad = o.maxProfundidad ?? 5;
  const maxPorRegistroHora = o.maxPorRegistroHora ?? 10;
  const m = (trx: Trx) => trx as unknown as Kysely<TablasMotor>;
  const cat = catalogo as unknown as Catalogo<never>;

  async function definicion(trx: Trx, reglaId: string, version: number) {
    const row = await m(trx)
      .selectFrom('rule_versions')
      .select('definition')
      .where('rule_id', '=', reglaId)
      .where('version', '=', version)
      .executeTakeFirstOrThrow();
    return row.definition;
  }

  async function ejecucionesDelMes(trx: Trx, orgId: string, ahora: Date): Promise<number> {
    const inicio = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), 1));
    const { n } = await m(trx)
      .selectFrom('executions')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('org_id', '=', orgId)
      .where('created_at', '>=', inicio)
      .where('status', '!=', 'salteada')
      .executeTakeFirstOrThrow();
    return Number(n);
  }

  async function cancelarAbiertas(trx: Trx, reglaId: string, motivo: string): Promise<number> {
    const rows = await m(trx)
      .updateTable('executions')
      .set({
        status: 'cancelada',
        error: motivo,
        finished_at: reloj(),
        updated_at: reloj(),
        wake_at: null,
      })
      .where('rule_id', '=', reglaId)
      .where('status', 'in', ABIERTOS)
      .returning('id')
      .execute();
    return rows.length;
  }

  function validar(def: DefinicionRegla) {
    const errores = validarRegla(def, cat);
    if (errores.length) throw new ErrorMotor('regla_invalida', 'La regla tiene errores.', errores);
  }

  async function bloquearReglas(trx: Trx, orgId: string) {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`motor-reglas:${orgId}`}, 0))`.execute(
      trx,
    );
  }

  async function reglaDe(trx: Trx, id: string) {
    const regla = await m(trx)
      .selectFrom('rules')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (!regla) throw new ErrorMotor('no_existe', 'La regla no existe.');
    return regla;
  }

  /**
   * Anota un evento en la bandeja de salida, dentro de la transacción del cambio que lo provoca:
   * o se guardan los dos o ninguno. Con `claveUnica`, un evento repetido no se anota dos veces.
   */
  async function emitir(trx: Trx, e: NuevoEvento): Promise<boolean> {
    const rows = await m(trx)
      .insertInto('outbox_events')
      .values({
        org_id: e.orgId,
        type: e.tipo,
        entity: e.entidad,
        record_id: e.registroId,
        rule_id: e.reglaId ?? null,
        data: JSON.stringify(e.datos ?? {}),
        dedupe_key: e.claveUnica ?? null,
      })
      .onConflict((oc) => oc.columns(['org_id', 'dedupe_key']).doNothing())
      .returning('id')
      .execute();
    return rows.length > 0;
  }

  return {
    catalogo,

    emitir,

    async eventosPendientes(limite = 100): Promise<Pendiente[]> {
      const { rows } = await sql<{ id: string; org_id: string }>`
        select * from motor_eventos_pendientes(${limite})`.execute(o.db);
      return rows.map((r) => ({ id: r.id, orgId: r.org_id }));
    },

    async ejecucionesVencidas(limite = 100): Promise<Pendiente[]> {
      const { rows } = await sql<{ id: string; org_id: string }>`
        select * from motor_ejecuciones_vencidas(${limite})`.execute(o.db);
      return rows.map((r) => ({ id: r.id, orgId: r.org_id }));
    },

    /**
     * El evaluador: toma un evento, busca las reglas activas de esa empresa que lo escuchan, mira
     * sus condiciones con los datos actuales y crea una ejecución por cada una que coincide.
     * Devuelve las ejecuciones nuevas, listas para correr.
     */
    despachar(orgId: string, eventoId: string): Promise<string[]> {
      return adaptador.enEmpresa(orgId, async (trx) => {
        const ahora = reloj();
        // Candado: si otro trabajador ya tomó este evento, se saltea.
        const evento = await m(trx)
          .selectFrom('outbox_events')
          .selectAll()
          .where('id', '=', eventoId)
          .where('dispatched_at', 'is', null)
          .forUpdate()
          .skipLocked()
          .executeTakeFirst();
        if (!evento) return [];
        await m(trx)
          .updateTable('outbox_events')
          .set({ dispatched_at: ahora })
          .where('id', '=', evento.id)
          .execute();

        let consulta = m(trx).selectFrom('rules').selectAll().where('status', '=', 'activa');
        consulta = evento.rule_id
          ? consulta.where('id', '=', evento.rule_id)
          : consulta.where('trigger_key', '=', evento.type);
        const reglas = await consulta.execute();
        if (!reglas.length) return [];

        const profundidad = evento.chain ? evento.chain.profundidad + 1 : 0;
        const registro = await adaptador.leerRegistro(trx, evento.entity, evento.record_id);
        if (!registro) return [];
        const cupos = await adaptador.cupos(trx, orgId);
        let usadas =
          cupos.ejecucionesPorMes === null ? 0 : await ejecucionesDelMes(trx, orgId, ahora);

        const nuevas: string[] = [];
        for (const regla of reglas) {
          // Una regla no se redispara con un evento que salió de su propia ejecución.
          if (evento.chain?.reglaId === regla.id) continue;
          const def = await definicion(trx, regla.id, regla.current_version);
          const { ok, traza } = evaluar(def.condiciones, registro);
          if (!ok) continue;

          let estado: EstadoEjecucion = 'pendiente';
          let error: string | null = null;
          if (profundidad >= maxProfundidad) {
            estado = 'cancelada';
            error = `Cadena cortada: ${String(maxProfundidad)} reglas seguidas disparándose entre sí.`;
          } else if (cupos.ejecucionesPorMes !== null && usadas >= cupos.ejecucionesPorMes) {
            estado = 'salteada';
            error = 'Salteada por cupo: se usaron todas las ejecuciones del mes.';
          } else {
            const { n } = await m(trx)
              .selectFrom('executions')
              .select((eb) => eb.fn.countAll<string>().as('n'))
              .where('rule_id', '=', regla.id)
              .where('record_id', '=', evento.record_id)
              .where('created_at', '>', new Date(ahora.getTime() - 3_600_000))
              .where('status', '!=', 'salteada')
              .executeTakeFirstOrThrow();
            if (Number(n) >= maxPorRegistroHora) {
              estado = 'salteada';
              error = `Freno por registro: corrió ${String(maxPorRegistroHora)} veces en la última hora sobre el mismo registro.`;
            }
          }

          const fila = await m(trx)
            .insertInto('executions')
            .values({
              org_id: orgId,
              rule_id: regla.id,
              rule_version: regla.current_version,
              event_id: evento.id,
              entity: evento.entity,
              record_id: evento.record_id,
              status: estado,
              conditions: JSON.stringify(traza),
              chain_depth: profundidad,
              error,
              finished_at: estado === 'pendiente' ? null : ahora,
            })
            // Ejecución única: el mismo evento no crea dos ejecuciones de la misma regla.
            .onConflict((oc) => oc.columns(['rule_id', 'event_id']).doNothing())
            .returning('id')
            .executeTakeFirst();
          if (fila && estado === 'pendiente') {
            nuevas.push(fila.id);
            usadas += 1;
          }
        }
        return nuevas;
      });
    },

    /**
     * Un trabajador corre una ejecución: la toma con candado (si otro la tiene, la deja), revisa
     * que siga valiendo y corre los pasos desde donde quedó. Devuelve cómo quedó, o null si no
     * le tocaba.
     */
    correr(orgId: string, ejecucionId: string): Promise<EstadoEjecucion | null> {
      return adaptador.enEmpresa(orgId, async (trx) => {
        const ahora = reloj();
        const x = await m(trx)
          .selectFrom('executions')
          .selectAll()
          .where('id', '=', ejecucionId)
          .forUpdate()
          .skipLocked()
          .executeTakeFirst();
        if (!x) return null;
        if (TERMINALES.includes(x.status)) return x.status;
        if (x.wake_at && x.wake_at > ahora) return x.status;

        const terminar = async (status: EstadoEjecucion, error: string | null) => {
          await m(trx)
            .updateTable('executions')
            .set({ status, error, wake_at: null, finished_at: ahora, updated_at: ahora })
            .where('id', '=', x.id)
            .execute();
          return status;
        };

        const regla = await m(trx)
          .selectFrom('rules')
          .selectAll()
          .where('id', '=', x.rule_id)
          .executeTakeFirstOrThrow();
        // Pausada: la espera queda congelada hasta que se reactive.
        if (regla.status === 'pausada') return x.status;
        if (regla.status === 'inactiva') return terminar('cancelada', 'La regla se desactivó.');

        const def = await definicion(trx, regla.id, x.rule_version);
        const registro = await adaptador.leerRegistro(trx, x.entity, x.record_id);
        if (!registro) return terminar('cancelada', 'El registro ya no existe.');
        // Al despertar no se dan las condiciones por buenas: se vuelven a mirar.
        if (x.status === 'esperando') {
          if (def.salida && evaluar(def.salida, registro).ok)
            return terminar('cancelada', 'Se cumplió la condición de salida.');
          if (!evaluar(def.condiciones, registro).ok)
            return terminar('cancelada', 'Ya no se cumplen las condiciones.');
        }

        const hechos = await m(trx)
          .selectFrom('execution_steps')
          .select('step_index')
          .where('execution_id', '=', x.id)
          .where('status', '=', 'hecho')
          .execute();
        const horario = await adaptador.horario(trx, orgId);
        const cadena: Cadena = { ejecucionId: x.id, reglaId: regla.id, profundidad: x.chain_depth };
        // Todo evento que nazca de estas acciones lleva la cadena (default de outbox_events.chain).
        await sql`select set_config('motor.cadena', ${JSON.stringify(cadena)}, true)`.execute(trx);

        const desenlace = await correrPasos({
          pasos: def.pasos,
          desde: x.next_step,
          hechos: new Set(hechos.map((h) => h.step_index)),
          intentos: x.attempts,
          ahora,
          horario,
          ...(o.azar ? { azar: o.azar } : {}),
          correrAccion: async (indice, paso) => {
            const accion = catalogo.acciones.find((a) => a.clave === paso.accion);
            if (!accion) throw new Error(`La acción «${paso.accion}» ya no existe.`);
            // Cada paso en su punto de guardado: si falla, se deshace solo lo suyo.
            await sql`savepoint motor_paso`.execute(trx);
            try {
              const r = await accion.correr(
                {
                  trx,
                  orgId,
                  registro,
                  entidad: x.entity,
                  registroId: x.record_id,
                  regla: { id: regla.id, nombre: regla.name },
                  claveIdempotencia: `${x.id}:${String(indice)}`,
                  ahora,
                },
                paso.params,
              );
              await sql`release savepoint motor_paso`.execute(trx);
              return r;
            } catch (err) {
              await sql`rollback to savepoint motor_paso`.execute(trx);
              throw err;
            }
          },
          anotar: async (b) => {
            await m(trx)
              .insertInto('execution_steps')
              .values({
                org_id: orgId,
                execution_id: x.id,
                step_index: b.indice,
                kind: b.tipo,
                status: b.estado,
                summary: b.resumen ?? null,
                ref_table: b.ref?.tabla ?? null,
                ref_id: b.ref?.id ?? null,
                error: b.error ?? null,
                duration_ms: b.ms,
              })
              .onConflict((oc) =>
                oc.columns(['execution_id', 'step_index']).doUpdateSet((eb) => ({
                  status: eb.ref('excluded.status'),
                  summary: eb.ref('excluded.summary'),
                  ref_table: eb.ref('excluded.ref_table'),
                  ref_id: eb.ref('excluded.ref_id'),
                  error: eb.ref('excluded.error'),
                  duration_ms: eb.ref('excluded.duration_ms'),
                  attempts: sql<number>`execution_steps.attempts + 1`,
                  updated_at: ahora,
                })),
              )
              .execute();
          },
        });

        const comun = { updated_at: ahora };
        switch (desenlace.estado) {
          case 'completada':
            await m(trx)
              .updateTable('executions')
              .set({
                ...comun,
                status: 'completada',
                next_step: def.pasos.length,
                attempts: 0,
                error: null,
                wake_at: null,
                finished_at: ahora,
              })
              .where('id', '=', x.id)
              .execute();
            break;
          case 'esperando':
            await m(trx)
              .updateTable('executions')
              .set({
                ...comun,
                status: 'esperando',
                next_step: desenlace.siguiente,
                attempts: 0,
                error: null,
                wake_at: desenlace.despierta,
              })
              .where('id', '=', x.id)
              .execute();
            break;
          case 'reintentando':
            await m(trx)
              .updateTable('executions')
              .set({
                ...comun,
                status: 'reintentando',
                next_step: desenlace.siguiente,
                attempts: desenlace.intentos,
                error: desenlace.error,
                wake_at: desenlace.despierta,
              })
              .where('id', '=', x.id)
              .execute();
            break;
          case 'fallida':
            await m(trx)
              .updateTable('executions')
              .set({
                ...comun,
                status: 'fallida',
                next_step: desenlace.siguiente,
                attempts: desenlace.intentos,
                error: desenlace.error,
                wake_at: null,
                finished_at: ahora,
              })
              .where('id', '=', x.id)
              .execute();
            break;
        }
        return desenlace.estado;
      });
    },

    /**
     * El programador convierte la inactividad en eventos: por cada regla activa de inactividad,
     * los registros quietos desde antes del plazo. La clave incluye desde cuándo está quieto, así
     * un registro que sigue quieto no genera un evento cada día (una vez por período).
     */
    async revisarInactividad(): Promise<number> {
      const { rows } = await sql<{ id: string; org_id: string }>`
        select * from motor_reglas_inactividad()`.execute(o.db);
      const porEmpresa = new Map<string, typeof rows>();
      for (const r of rows) porEmpresa.set(r.org_id, [...(porEmpresa.get(r.org_id) ?? []), r]);
      let emitidos = 0;
      for (const [orgId, reglas] of porEmpresa) {
        emitidos += await adaptador.enEmpresa(orgId, async (trx) => {
          let n = 0;
          for (const { id } of reglas) {
            const regla = await m(trx)
              .selectFrom('rules')
              .selectAll()
              .where('id', '=', id)
              .executeTakeFirst();
            if (!regla) continue;
            const def = await definicion(trx, regla.id, regla.current_version);
            if (def.disparador.tipo !== 'inactividad') continue;
            const { entidad, dias } = def.disparador;
            const corte = new Date(reloj().getTime() - dias * 86_400_000);
            for (const r of await adaptador.inactivos(trx, entidad, corte)) {
              const nuevo = await emitir(trx, {
                orgId,
                tipo: `inactividad.${entidad}`,
                entidad,
                registroId: r.id,
                reglaId: regla.id,
                claveUnica: `inactividad:${regla.id}:${r.id}:${r.desde.toISOString()}`,
              });
              if (nuevo) n += 1;
            }
          }
          return n;
        });
      }
      return emitidos;
    },

    // ─── Simulación: no escribe nada, no cuenta en el cupo ───

    /** Qué haría la regla con este registro: cada condición con su valor y cada paso, sin hacerlo. */
    simular(orgId: string, def: DefinicionRegla, registroId: string) {
      validar(def);
      return adaptador.enEmpresa(orgId, async (trx) => {
        const entidad = entidadDe(def, cat) ?? '';
        const registro = await adaptador.leerRegistro(trx, entidad, registroId);
        if (!registro) throw new ErrorMotor('no_existe', 'El registro no existe.');
        const condiciones = evaluar(def.condiciones, registro);
        return {
          coincide: condiciones.ok,
          condiciones: condiciones.traza,
          salida: def.salida ? evaluar(def.salida, registro) : null,
          pasos: def.pasos.map((paso, indice) => ({
            indice,
            tipo: paso.tipo,
            descripcion:
              paso.tipo === 'esperar'
                ? describirEspera(paso)
                : (catalogo.acciones
                    .find((a) => a.clave === paso.accion)
                    ?.describir(paso.params, registro) ?? paso.accion),
          })),
        };
      });
    },

    /**
     * Qué habría pasado en los últimos días: cuántas veces se habría disparado y sobre qué
     * registros. Aproximado: mira los eventos de ese tipo y los datos de hoy de cada registro.
     */
    queHabriaPasado(orgId: string, def: DefinicionRegla, dias = 30) {
      validar(def);
      return adaptador.enEmpresa(orgId, async (trx) => {
        const d = def.disparador;
        const desde = new Date(reloj().getTime() - dias * 86_400_000);
        const coinciden = new Map<string, number>();
        if (d.tipo === 'evento') {
          const eventos = await m(trx)
            .selectFrom('outbox_events')
            .select(['record_id', 'entity'])
            .where('type', '=', d.evento)
            .where('created_at', '>=', desde)
            .limit(1000)
            .execute();
          const cache = new Map<string, Registro | null>();
          for (const ev of eventos) {
            if (!cache.has(ev.record_id))
              cache.set(ev.record_id, await adaptador.leerRegistro(trx, ev.entity, ev.record_id));
            const reg = cache.get(ev.record_id);
            if (reg && evaluar(def.condiciones, reg).ok)
              coinciden.set(ev.record_id, (coinciden.get(ev.record_id) ?? 0) + 1);
          }
        } else if (d.tipo === 'inactividad') {
          const corte = new Date(reloj().getTime() - d.dias * 86_400_000);
          for (const r of await adaptador.inactivos(trx, d.entidad, corte)) {
            const reg = await adaptador.leerRegistro(trx, d.entidad, r.id);
            if (reg && evaluar(def.condiciones, reg).ok) coinciden.set(r.id, 1);
          }
        }
        const veces = [...coinciden.values()].reduce((a, b) => a + b, 0);
        return { dias, veces, registros: [...coinciden.keys()].slice(0, 20) };
      });
    },

    // ─── Administración de reglas (dentro de una transacción de la app, ya en la empresa) ───

    async crearRegla(
      trx: Trx,
      r: {
        orgId: string;
        nombre: string;
        definicion: DefinicionRegla;
        usuarioId: string | null;
        plantilla?: string;
      },
    ): Promise<string> {
      validar(r.definicion);
      const { id } = await m(trx)
        .insertInto('rules')
        .values({
          org_id: r.orgId,
          name: r.nombre,
          trigger_key: claveDisparador(r.definicion),
          template_key: r.plantilla ?? null,
          created_by: r.usuarioId,
          updated_by: r.usuarioId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await m(trx)
        .insertInto('rule_versions')
        .values({
          org_id: r.orgId,
          rule_id: id,
          version: 1,
          definition: JSON.stringify(r.definicion),
          created_by: r.usuarioId,
        })
        .execute();
      return id;
    },

    /**
     * Guardar cambios crea una versión nueva. Las ejecuciones en curso siguen con la versión con
     * la que empezaron (`seguir`, por defecto) o se cancelan (`cancelar`).
     */
    async editarRegla(
      trx: Trx,
      r: {
        orgId: string;
        id: string;
        nombre: string;
        definicion: DefinicionRegla;
        usuarioId: string | null;
        enCurso?: 'seguir' | 'cancelar';
      },
    ): Promise<{ version: number; canceladas: number }> {
      validar(r.definicion);
      const regla = await reglaDe(trx, r.id);
      const version = regla.current_version + 1;
      await m(trx)
        .insertInto('rule_versions')
        .values({
          org_id: r.orgId,
          rule_id: r.id,
          version,
          definition: JSON.stringify(r.definicion),
          created_by: r.usuarioId,
        })
        .execute();
      await m(trx)
        .updateTable('rules')
        .set({
          name: r.nombre,
          trigger_key: claveDisparador(r.definicion),
          current_version: version,
          updated_by: r.usuarioId,
          updated_at: reloj(),
        })
        .where('id', '=', r.id)
        .execute();
      const canceladas =
        r.enCurso === 'cancelar'
          ? await cancelarAbiertas(trx, r.id, 'Se guardó una versión nueva de la regla.')
          : 0;
      return { version, canceladas };
    },

    /** Activar respeta el cupo de reglas activas del plan; desactivar cancela lo que está en curso. */
    async cambiarEstado(
      trx: Trx,
      r: { orgId: string; id: string; estado: EstadoRegla; usuarioId: string | null },
    ): Promise<{ canceladas: number }> {
      await bloquearReglas(trx, r.orgId);
      const regla = await reglaDe(trx, r.id);
      if (r.estado === 'activa' && regla.status !== 'activa') {
        const { reglasActivas } = await adaptador.cupos(trx, r.orgId);
        if (reglasActivas !== null) {
          const { n } = await m(trx)
            .selectFrom('rules')
            .select((eb) => eb.fn.countAll<string>().as('n'))
            .where('status', '=', 'activa')
            .executeTakeFirstOrThrow();
          if (Number(n) >= reglasActivas)
            throw new ErrorMotor(
              'limite_reglas',
              `Tu plan permite hasta ${String(reglasActivas)} reglas activas. Pausá o desactivá otra primero.`,
            );
        }
      }
      await m(trx)
        .updateTable('rules')
        .set({ status: r.estado, updated_by: r.usuarioId, updated_at: reloj() })
        .where('id', '=', r.id)
        .execute();
      const canceladas =
        r.estado === 'inactiva' ? await cancelarAbiertas(trx, r.id, 'La regla se desactivó.') : 0;
      return { canceladas };
    },

    async borrarRegla(trx: Trx, id: string): Promise<void> {
      await reglaDe(trx, id);
      await m(trx).deleteFrom('rules').where('id', '=', id).execute();
    },

    /** Las reglas con lo que pasó en los últimos 30 días (corridas y fallas). */
    async listarReglas(trx: Trx) {
      const [reglas, stats] = await Promise.all([
        m(trx).selectFrom('rules').selectAll().orderBy('created_at', 'desc').execute(),
        m(trx)
          .selectFrom('executions')
          .select(['rule_id', 'status', (eb) => eb.fn.countAll<string>().as('n')])
          .where('created_at', '>=', new Date(reloj().getTime() - 30 * 86_400_000))
          .groupBy(['rule_id', 'status'])
          .execute(),
      ]);
      return reglas.map((r) => {
        const propias = stats.filter((s) => s.rule_id === r.id);
        const total = propias.reduce((a, s) => a + Number(s.n), 0);
        const fallidas = propias
          .filter((s) => s.status === 'fallida')
          .reduce((a, s) => a + Number(s.n), 0);
        return {
          id: r.id,
          nombre: r.name,
          estado: r.status,
          disparador: r.trigger_key,
          version: r.current_version,
          plantilla: r.template_key,
          actualizada: r.updated_at.toISOString(),
          corridas30d: total,
          fallidas30d: fallidas,
        };
      });
    },

    async verRegla(trx: Trx, id: string) {
      const regla = await reglaDe(trx, id);
      const versiones = await m(trx)
        .selectFrom('rule_versions')
        .select(['version', 'definition', 'created_by', 'created_at'])
        .where('rule_id', '=', id)
        .orderBy('version', 'desc')
        .execute();
      const actual = versiones.find((v) => v.version === regla.current_version);
      return {
        id: regla.id,
        nombre: regla.name,
        estado: regla.status,
        version: regla.current_version,
        definicion: actual?.definition ?? null,
        creadaPor: regla.created_by,
        editadaPor: regla.updated_by,
        versiones: versiones.map((v) => ({
          version: v.version,
          definicion: v.definition,
          autor: v.created_by,
          creada: v.created_at.toISOString(),
        })),
      };
    },

    async listarEjecuciones(
      trx: Trx,
      filtro: { reglaId?: string; estado?: EstadoEjecucion; limite?: number },
    ) {
      let q = m(trx)
        .selectFrom('executions')
        .innerJoin('rules', 'rules.id', 'executions.rule_id')
        .select([
          'executions.id',
          'executions.rule_id',
          'rules.name as rule_name',
          'executions.rule_version',
          'executions.entity',
          'executions.record_id',
          'executions.status',
          'executions.error',
          'executions.wake_at',
          'executions.chain_depth',
          'executions.created_at',
          'executions.finished_at',
        ])
        .orderBy('executions.created_at', 'desc')
        .limit(Math.min(filtro.limite ?? 50, 200));
      if (filtro.reglaId) q = q.where('executions.rule_id', '=', filtro.reglaId);
      if (filtro.estado) q = q.where('executions.status', '=', filtro.estado);
      const rows = await q.execute();
      return rows.map((x) => ({
        id: x.id,
        reglaId: x.rule_id,
        regla: x.rule_name,
        version: x.rule_version,
        entidad: x.entity,
        registroId: x.record_id,
        estado: x.status,
        error: x.error,
        despierta: x.wake_at?.toISOString() ?? null,
        profundidad: x.chain_depth,
        creada: x.created_at.toISOString(),
        terminada: x.finished_at?.toISOString() ?? null,
      }));
    },

    async verEjecucion(trx: Trx, id: string) {
      const x = await m(trx)
        .selectFrom('executions')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      if (!x) throw new ErrorMotor('no_existe', 'La ejecución no existe.');
      const [pasos, evento] = await Promise.all([
        m(trx)
          .selectFrom('execution_steps')
          .selectAll()
          .where('execution_id', '=', id)
          .orderBy('step_index')
          .execute(),
        x.event_id
          ? m(trx)
              .selectFrom('outbox_events')
              .select(['type', 'chain', 'created_at'])
              .where('id', '=', x.event_id)
              .executeTakeFirst()
          : undefined,
      ]);
      return {
        id: x.id,
        reglaId: x.rule_id,
        version: x.rule_version,
        entidad: x.entity,
        registroId: x.record_id,
        estado: x.status,
        error: x.error,
        intentos: x.attempts,
        despierta: x.wake_at?.toISOString() ?? null,
        condiciones: x.conditions,
        evento: evento
          ? { tipo: evento.type, cadena: evento.chain, creado: evento.created_at.toISOString() }
          : null,
        creada: x.created_at.toISOString(),
        terminada: x.finished_at?.toISOString() ?? null,
        pasos: pasos.map((p) => ({
          indice: p.step_index,
          tipo: p.kind,
          estado: p.status,
          resumen: p.summary,
          ref: p.ref_table && p.ref_id ? { tabla: p.ref_table, id: p.ref_id } : null,
          error: p.error,
          intentos: p.attempts,
          ms: p.duration_ms,
        })),
      };
    },

    /** «Reintentar» del panel de fallas: retoma desde el paso que falló, sin repetir lo hecho. */
    async reintentar(trx: Trx, id: string): Promise<void> {
      const rows = await m(trx)
        .updateTable('executions')
        .set({
          status: 'reintentando',
          attempts: 0,
          wake_at: reloj(),
          finished_at: null,
          updated_at: reloj(),
        })
        .where('id', '=', id)
        .where('status', '=', 'fallida')
        .returning('id')
        .execute();
      if (!rows.length)
        throw new ErrorMotor('no_existe', 'Solo se reintenta una ejecución fallida.');
    },

    /** Disparador manual: un evento dirigido a la regla por cada registro elegido. */
    async ejecutarManual(
      trx: Trx,
      r: { orgId: string; reglaId: string; registroIds: string[] },
    ): Promise<number> {
      const regla = await reglaDe(trx, r.reglaId);
      const def = await definicion(trx, regla.id, regla.current_version);
      const entidad = entidadDe(def, cat);
      if (!entidad) throw new ErrorMotor('regla_invalida', 'La regla no tiene entidad.');
      const marca = reloj().toISOString();
      let n = 0;
      for (const registroId of r.registroIds) {
        if (
          await emitir(trx, {
            orgId: r.orgId,
            tipo: `manual.${entidad}`,
            entidad,
            registroId,
            reglaId: regla.id,
            claveUnica: `manual:${regla.id}:${registroId}:${marca}`,
          })
        )
          n += 1;
      }
      return n;
    },
  };
}

export type Motor<Trx extends Conexion> = ReturnType<typeof createMotor<Trx>>;
