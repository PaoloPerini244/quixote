import type { Pendiente } from '@paoloperini/motor';
import type { Logger } from 'pino';
import type { PgBoss } from 'pg-boss';

/** Lo que la cola usa del motor (el de Quixote, o uno falso en los tests). */
export interface MotorJobs {
  eventosPendientes(limite?: number): Promise<Pendiente[]>;
  ejecucionesVencidas(limite?: number): Promise<Pendiente[]>;
  despachar(orgId: string, eventoId: string): Promise<string[]>;
  correr(orgId: string, ejecucionId: string): Promise<unknown>;
  revisarInactividad(): Promise<number>;
}

/** Lo que se corre cada hora además del motor (lo que antes iba con `setInterval`). */
export interface TareasHorarias {
  /** Umbrales, viernes sin horas y cronómetros olvidados → eventos (`programador.ts`). */
  programar(): Promise<number>;
  purgarVencidas(): Promise<unknown>;
  recordarCobranzas(): Promise<unknown>;
  /** Ejecuciones creadas que nunca se encolaron (`pendientes.ts`). */
  ejecucionesPendientes(): Promise<Pendiente[]>;
}

/** Lo que la cola usa de pg-boss. */
export type Cola = Pick<PgBoss, 'createQueue' | 'send' | 'work' | 'schedule'>;

export const COLAS = {
  barrido: 'motor-barrido',
  evento: 'motor-evento',
  ejecucion: 'motor-ejecucion',
  inactividad: 'motor-inactividad',
  horaria: 'quixote-horaria',
} as const;

interface TrabajoEvento {
  orgId: string;
  eventoId: string;
}
interface TrabajoEjecucion {
  orgId: string;
  ejecucionId: string;
}

/**
 * El motor sobre pg-boss (una cola hecha con tablas de Postgres, sin otro servicio), igual que en
 * Trebol:
 *
 * - **Barrido** (cada 5 s): eventos pendientes y esperas vencidas → un trabajo por cada uno. Si el
 *   proceso se cae, lo pendiente sigue en la base y el próximo barrido lo retoma.
 * - **Evento**: el evaluador crea las ejecuciones y las encola.
 * - **Ejecución**: corre los pasos, dentro de la cuenta del trabajo.
 * - **Inactividad** (cada hora): «7 días sin horas» → eventos.
 * - **Horaria** (cada hora, al minuto 5): el programador de Quixote, la purga de cuentas de ejemplo
 *   vencidas, los recordatorios de cobranza y las ejecuciones que quedaron sin encolar (el proceso se
 *   cayó entre crearlas y encolarlas, o la regla estaba en pausa).
 *
 * Los trabajos van agrupados por cuenta (`group`), como mucho 2 a la vez de la misma: si una cuenta
 * dispara 10.000 ejecuciones, las de las otras siguen pasando.
 */
export function createMotorJobs({
  cola,
  motor,
  horarias,
  logger,
}: {
  cola: Cola;
  motor: MotorJobs;
  horarias: TareasHorarias;
  logger: Logger;
}) {
  const enviarEjecucion = (orgId: string, ejecucionId: string) =>
    cola.send(COLAS.ejecucion, { orgId, ejecucionId } satisfies TrabajoEjecucion, {
      singletonKey: ejecucionId,
      group: { id: orgId },
    });

  async function barrer(): Promise<void> {
    const [eventos, vencidas] = await Promise.all([
      motor.eventosPendientes(),
      motor.ejecucionesVencidas(),
    ]);
    for (const e of eventos)
      await cola.send(COLAS.evento, { orgId: e.orgId, eventoId: e.id } satisfies TrabajoEvento, {
        singletonKey: e.id,
        group: { id: e.orgId },
      });
    for (const x of vencidas) await enviarEjecucion(x.orgId, x.id);
  }

  async function despachar(t: TrabajoEvento): Promise<void> {
    const nuevas = await motor.despachar(t.orgId, t.eventoId);
    for (const id of nuevas) await enviarEjecucion(t.orgId, id);
  }

  async function correr(t: TrabajoEjecucion): Promise<void> {
    const estado = await motor.correr(t.orgId, t.ejecucionId);
    logger.info({ tenantId: t.orgId, ejecucion: t.ejecucionId, estado }, 'Ejecución del motor');
  }

  async function retomarPendientes(): Promise<number> {
    const pendientes = await horarias.ejecucionesPendientes();
    for (const x of pendientes) await enviarEjecucion(x.orgId, x.id);
    return pendientes.length;
  }

  /** Cada tarea por separado: si una falla, las otras corren igual. */
  async function cadaHora(): Promise<void> {
    const tareas = [
      ['programador', () => horarias.programar()],
      ['purga de cuentas vencidas', () => horarias.purgarVencidas()],
      ['recordatorios de cobranza', () => horarias.recordarCobranzas()],
      ['ejecuciones sin encolar', () => retomarPendientes()],
    ] as const;
    for (const [nombre, tarea] of tareas) {
      try {
        const r = await tarea();
        logger.info({ resultado: r }, `Tarea horaria: ${nombre}`);
      } catch (err) {
        logger.error({ err }, `Falló la tarea horaria: ${nombre}`);
      }
    }
  }

  return {
    barrer,
    despachar,
    correr,
    cadaHora,
    async start(): Promise<void> {
      await cola.createQueue(COLAS.barrido, { policy: 'singleton' });
      await cola.createQueue(COLAS.inactividad, { policy: 'singleton' });
      await cola.createQueue(COLAS.horaria, { policy: 'singleton' });
      await cola.createQueue(COLAS.evento, { policy: 'stately', retryLimit: 3 });
      await cola.createQueue(COLAS.ejecucion, { policy: 'stately', retryLimit: 3 });
      const porCuenta = { localConcurrency: 4, localGroupConcurrency: 2 };
      await cola.work<TrabajoEvento>(COLAS.evento, porCuenta, async (jobs) => {
        for (const job of jobs) await despachar(job.data);
      });
      await cola.work<TrabajoEjecucion>(COLAS.ejecucion, porCuenta, async (jobs) => {
        for (const job of jobs) await correr(job.data);
      });
      await cola.work(COLAS.barrido, () => barrer());
      await cola.work(COLAS.inactividad, async () => {
        logger.info({ eventos: await motor.revisarInactividad() }, 'Revisión de inactividad');
      });
      await cola.work(COLAS.horaria, () => cadaHora());
      await cola.schedule(COLAS.barrido, '*/5 * * * * *', null, { precision: 'second' });
      await cola.schedule(COLAS.inactividad, '0 * * * *');
      await cola.schedule(COLAS.horaria, '5 * * * *');
      // Al arrancar, una vez (Render duerme: el reloj de la hora puede haberse salteado).
      await cola.send(COLAS.horaria, null);
    },
  };
}
