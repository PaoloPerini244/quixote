# @paoloperini/motor

Motor de reglas para apps multi-empresa sobre Postgres y Kysely: **cuando** pasa algo → **si** se cumple algo → **hacer** algo.

- Bandeja de salida (`outbox_events`): el evento se guarda en la misma transacción que el cambio.
- Evaluador de condiciones (Y/O anidados) con traza de cada valor.
- Esperas (por tiempo y en horario hábil), reintentos con espera creciente, candados (`for update skip locked`).
- Registro de ejecuciones y pasos, idempotencia por evento, por ejecución y por paso, y corte de bucles.
- Simulación: qué haría con un registro y qué habría pasado en los últimos 30 días.

El núcleo no conoce ninguna app: cada una le pasa su **catálogo** (entidades, disparadores, acciones y plantillas) y un **adaptador** de datos (cómo leer sus registros, qué es «sin movimiento», cupos y horario).

```ts
import { createMotor, migracionMotor } from '@paoloperini/motor';

// En una migración de la app:
export const { up, down } = migracionMotor({ tablaEmpresas: 'organizations' });

const motor = createMotor({ db, catalogo, adaptador });
await motor.emitir(trx, { orgId, tipo: 'contacto.creado', entidad: 'contacto', registroId });
```

La cola y el reloj los pone la app (en Trebol, pg-boss): `eventosPendientes` → `despachar`, `ejecucionesVencidas` → `correr` y `revisarInactividad` cada hora.

Licencia MIT.

> En Quixote: copia fijada del commit `98e399b` de Trebol (`packages/motor`) hasta que el paquete se publique en npm; entonces se reemplaza por `"@paoloperini/motor": "<versión>"` en `apps/api` y se borra esta carpeta. No se edita acá: los cambios van en Trebol.
