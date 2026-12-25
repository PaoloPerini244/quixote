import type { Pendiente } from '@paoloperini/motor';
import { sql } from 'kysely';
import type { Logger } from 'pino';
import { withTenant, type Db } from '../db/index.js';

/**
 * Ejecuciones en «pendiente» hace más de 5 minutos. El motor las crea al despachar el evento y recién
 * después van a la cola: si el proceso se cae en el medio, o la regla estaba en pausa cuando les
 * tocó, no las retoma nadie (el barrido solo mira eventos y esperas). Volver a encolar una que ya
 * está en la cola no la duplica (`singletonKey`), y una que ya terminó no se corre de nuevo.
 */
export async function ejecucionesPendientes(db: Db, logger: Logger): Promise<Pendiente[]> {
  const cuentas = await db.selectFrom('tenants').select('id').execute();
  const pendientes: Pendiente[] = [];
  for (const c of cuentas) {
    try {
      const { rows } = await withTenant(db, c.id, (trx) =>
        sql<{ id: string }>`select x.id from executions x join rules r on r.id = x.rule_id
          where x.org_id = ${c.id} and x.status = 'pendiente' and r.status = 'activa'
            and x.created_at < now() - interval '5 minutes'
          order by x.created_at limit 500`.execute(trx),
      );
      pendientes.push(...rows.map((x) => ({ orgId: c.id, id: x.id })));
    } catch (err) {
      logger.error({ err, tenantId: c.id }, 'No se pudieron leer las ejecuciones pendientes');
    }
  }
  return pendientes;
}
