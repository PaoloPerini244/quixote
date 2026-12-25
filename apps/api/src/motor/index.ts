import { createMotor, type Motor } from '@paoloperini/motor';
import type { Db } from '../db/index.js';
import { createAdaptador } from './adaptador.js';
import { crearCatalogoQuixote, type DepsCatalogo } from './catalogo.js';

export type QuixoteMotor = Motor<Db>;

/** El motor con el catálogo y el adaptador de Quixote: lo usan las rutas de reglas y la cola. */
export function createQuixoteMotor(db: Db, deps: DepsCatalogo, reloj?: () => Date): QuixoteMotor {
  return createMotor<Db>({
    db,
    catalogo: crearCatalogoQuixote(deps),
    adaptador: createAdaptador(db, reloj),
    ...(reloj ? { reloj } : {}),
  });
}

export { PLANTILLAS } from './catalogo.js';
