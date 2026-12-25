import { FallaPermanente } from '@paoloperini/motor';
import { withTenant, type Db } from '../db/index.js';
import type { FacturacionService } from '../facturacion/servicio.js';
import { AppError } from '../http/errors.js';

/**
 * Acción «borrador del hito»: arma el borrador con el primer talonario activo, en nombre del dueño
 * de la cuenta (las reglas actúan como «el sistema»; el borrador queda para que una persona lo
 * revise y lo emita). Sin talonario activo devuelve null y la acción falla sin reintentar.
 */
export function createBorradorHito(db: Db, facturacion: FacturacionService) {
  return async (tenantId: string, hitoId: string): Promise<string | null> => {
    const datos = await withTenant(db, tenantId, (trx) =>
      trx
        .selectFrom('hitos as h')
        .innerJoin('usuarios as u', (j) => j.onRef('u.tenant_id', '=', 'h.tenant_id'))
        .leftJoin('talonarios as t', (j) =>
          j.onRef('t.tenant_id', '=', 'h.tenant_id').on('t.activo', '=', true),
        )
        .select(['h.proyecto_id', 'u.id as duenio', 't.id as talonario'])
        .where('h.tenant_id', '=', tenantId)
        .where('h.id', '=', hitoId)
        .where('u.rol', '=', 'duenio')
        .orderBy('t.punto_venta')
        .executeTakeFirst(),
    );
    if (!datos?.talonario) return null;
    try {
      const { id } = await facturacion.facturarProyecto(
        { tenantId, usuarioId: datos.duenio, rol: 'duenio' },
        {
          proyectoId: datos.proyecto_id,
          talonarioId: datos.talonario,
          horaIds: [],
          hitoIds: [hitoId],
        },
      );
      return id;
    } catch (err) {
      // Un rechazo del negocio (ya facturado, faltan datos) no cambia por reintentar.
      if (err instanceof AppError) throw new FallaPermanente(err.message);
      throw err;
    }
  };
}
