import { claveDisparador } from '@paoloperini/motor';
import type { Db } from '../db/index.js';
import { PLANTILLAS } from './catalogo.js';

/**
 * La cuenta de ejemplo arranca con todas las plantillas del catálogo activas. Se siembran antes que
 * el resto de los datos: los eventos de la semilla (gastos, movimientos del banco) ya las disparan,
 * y el invitado ve en el historial y en la campana lo que hicieron.
 */
export async function sembrarReglas(trx: Db, tenantId: string, duenioId: string): Promise<void> {
  for (const p of PLANTILLAS) {
    const regla = await trx
      .insertInto('rules')
      .values({
        org_id: tenantId,
        name: p.nombre,
        status: 'activa',
        trigger_key: claveDisparador(p.definicion),
        template_key: p.clave,
        created_by: duenioId,
        updated_by: duenioId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('rule_versions')
      .values({
        org_id: tenantId,
        rule_id: regla.id,
        version: 1,
        definition: JSON.stringify(p.definicion),
        created_by: duenioId,
      })
      .execute();
  }
}
