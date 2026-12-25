import { useQueryClient, type Query } from '@tanstack/react-query';
import { Alert, Button } from 'antd';
import { useCallback, useSyncExternalStore } from 'react';
import { ApiError } from '../api/http.ts';

/**
 * Consulta en pantalla que falló y no tiene nada para mostrar. Un 404 lo cuenta la propia pantalla
 * («no existe el proyecto»).
 */
const fallo = (q: Query) =>
  q.state.status === 'error' &&
  q.state.data === undefined &&
  q.isActive() &&
  !(q.state.error instanceof ApiError && q.state.error.status === 404);

/**
 * Aviso común a todas las pantallas de la cuenta: sin él, una lista que no se pudo traer se ve igual
 * que una lista vacía («no hay facturas»).
 */
export function ErroresDeCarga() {
  const client = useQueryClient();
  const suscribir = useCallback(
    (alCambiar: () => void) => client.getQueryCache().subscribe(alCambiar),
    [client],
  );
  const hayError = useSyncExternalStore(suscribir, () =>
    client.getQueryCache().getAll().some(fallo),
  );
  if (!hayError) return null;
  return (
    <Alert
      type="error"
      showIcon
      title="No se pudo cargar toda la información"
      description="Lo que ves puede estar vacío o incompleto. Probá de nuevo en un momento."
      style={{ marginBottom: 16 }}
      action={
        <Button
          size="small"
          onClick={() => {
            void client.refetchQueries({ predicate: fallo });
          }}
        >
          Reintentar
        </Button>
      }
    />
  );
}
