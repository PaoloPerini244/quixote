import { loadDotenv, parseConfig, parseOwnerUrl } from './config/env.js';
import { createAccesoService } from './acceso/servicio.js';
import { createTurnstileVerifier } from './acceso/turnstile.js';
import { createS3Almacen } from './archivos.js';
import { createCobranzasService } from './cobranzas/servicio.js';
import { createFacturacionService } from './facturacion/servicio.js';
import { createFinanzasService } from './finanzas/servicio.js';
import { createGastosService } from './gastos/servicio.js';
import { createBandejaMailer, createResendMailer } from './mail.js';
import { createNegocioService } from './negocio/servicio.js';
import { PgBoss } from 'pg-boss';
import { createDb, pingDb } from './db/index.js';
import { createBorradorHito } from './motor/borrador-hito.js';
import { createMotorJobs } from './motor/cola.js';
import { createQuixoteMotor } from './motor/index.js';
import { ejecucionesPendientes } from './motor/pendientes.js';
import { createProgramador } from './motor/programador.js';
import { createApp } from './http/app.js';
import { createLogger } from './logger.js';

loadDotenv();
const config = parseConfig(process.env);
const logger = createLogger(config);
const db = createDb(config.DATABASE_URL, 10, (err) => {
  logger.warn({ err }, 'Se cortó una conexión con la base');
});
const mailer = config.RESEND_API_KEY
  ? createResendMailer(config.RESEND_API_KEY, config.MAIL_FROM)
  : createBandejaMailer(logger);
// Sin Neon Storage configurado, los comprobantes de gastos quedan dentro de la base.
const almacen =
  config.STORAGE_BUCKET &&
  config.STORAGE_ENDPOINT &&
  config.STORAGE_ACCESS_KEY_ID &&
  config.STORAGE_SECRET_ACCESS_KEY
    ? createS3Almacen({
        STORAGE_ENDPOINT: config.STORAGE_ENDPOINT,
        STORAGE_REGION: config.STORAGE_REGION,
        STORAGE_BUCKET: config.STORAGE_BUCKET,
        STORAGE_ACCESS_KEY_ID: config.STORAGE_ACCESS_KEY_ID,
        STORAGE_SECRET_ACCESS_KEY: config.STORAGE_SECRET_ACCESS_KEY,
      })
    : null;
if (!almacen) logger.warn('Sin STORAGE_*: los archivos se guardan en la base');
/** Los archivos de una cuenta borrada: si el almacén falla, queda en el log y la purga sigue. */
async function borrarArchivos(tenantIds: string[]): Promise<void> {
  if (!almacen) return;
  for (const tenantId of tenantIds) {
    try {
      await almacen.borrarCuenta(tenantId);
    } catch (err) {
      logger.error({ err, tenantId }, 'Quedaron archivos de una cuenta borrada');
    }
  }
}
const acceso = createAccesoService(db, config.SESSION_SECRET, borrarArchivos);
const cobranzas = createCobranzasService(db, mailer);
const facturacion = createFacturacionService(db, mailer);
const motor = createQuixoteMotor(db, {
  mailer,
  borradorHito: createBorradorHito(db, facturacion),
});
const app = createApp({
  logger,
  health: {
    pingDb: () => pingDb(db),
    version: config.APP_VERSION,
    ...(config.IA_URL ? { iaUrl: config.IA_URL } : {}),
  },
  negocio: createNegocioService(db),
  facturacion,
  cobranzas: { cobranzas, gastos: createGastosService(db, almacen) },
  finanzas: createFinanzasService(db, almacen, cobranzas),
  reglas: { db, motor },
  acceso: {
    service: acceso,
    verifyTurnstile: createTurnstileVerifier(config.TURNSTILE_SECRET_KEY),
    ownerPasswordHash: config.OWNER_PASSWORD_HASH,
    webUrl: config.WEB_URL,
    secureCookies: config.NODE_ENV === 'production',
  },
});

// Motor de reglas sobre pg-boss (decisión 0013): la cola vive en la misma base, en el esquema
// `pgboss`, que crea al arrancar con el rol dueño. Corre en el mismo proceso que la API (Render).
// Cada hora: programador, purga de cuentas de ejemplo vencidas y recordatorios de cobranza.
const boss = new PgBoss({ connectionString: parseOwnerUrl(process.env), max: 3 });
boss.on('error', (err) => {
  logger.error({ err }, 'Error de pg-boss');
});
const programador = createProgramador(db, motor);
await boss.start();
await createMotorJobs({
  cola: boss,
  motor,
  horarias: {
    programar: () => programador.revisar(),
    purgarVencidas: () => acceso.purgarVencidas(),
    recordarCobranzas: () => cobranzas.recordarTodas(logger),
    ejecucionesPendientes: () => ejecucionesPendientes(db, logger),
  },
  logger,
}).start();

const server = app.listen(config.PORT, () => {
  logger.info(`API de Quixote en http://localhost:${config.PORT}`);
});

async function shutdown(): Promise<void> {
  // Primero lo que está en curso (pedidos y trabajos); la base se cierra recién al final.
  const cerrado = new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  server.closeIdleConnections();
  await boss.stop({ graceful: true });
  await cerrado;
  await db.destroy();
}
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
