import { existsSync } from 'node:fs';
import { z } from 'zod';

const DEV_SECRET = 'solo-para-desarrollo-local-no-usar-en-produccion';
export const TURNSTILE_TEST_SECRET = '1x0000000000000000000000000000000AA';

/** Un secreto por propósito: la API usa DATABASE_URL (rol sin dueño); las migraciones, DATABASE_URL_OWNER. */
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3010),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    /** Servicio de IA en Python (interno). Sin él, la salud lo informa como `sin_configurar`. */
    IA_URL: z.url().optional(),
    /** Versión publicada (el commit en Render); `dev` en local. */
    APP_VERSION: z.string().min(1).default('dev'),
    /** Clave de los HMAC de tokens e IPs (`openssl rand -base64 32`). Obligatoria en producción. */
    SESSION_SECRET: z.string().min(32).default(DEV_SECRET),
    /** Hash argon2id de la contraseña del dueño (`pnpm --filter @quixote/api owner:hash`). */
    OWNER_PASSWORD_HASH: z.string().startsWith('$argon2id$').optional(),
    /** Sin clave real, la de pruebas de Cloudflare, que siempre aprueba. Obligatoria en producción. */
    TURNSTILE_SECRET_KEY: z.string().min(1).default(TURNSTILE_TEST_SECRET),
    /** Origen de la web: arma el enlace de invitación y es el único Origin aceptado en escrituras. */
    WEB_URL: z.url().default('http://localhost:5190'),
    /** Mails (facturas). Sin clave, quedan en el log y no salen a internet. */
    RESEND_API_KEY: z.string().startsWith('re_').optional(),
    MAIL_FROM: z.string().min(3).default('Quixote <no-reply@quixote.paoloperini.dev>'),
    /** Neon Storage (S3). Sin bucket, los archivos se guardan en la base. */
    STORAGE_ENDPOINT: z.url().optional(),
    STORAGE_REGION: z.string().min(1).default('auto'),
    STORAGE_BUCKET: z.string().min(1).optional(),
    STORAGE_ACCESS_KEY_ID: z.string().min(1).optional(),
    STORAGE_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.STORAGE_BUCKET) {
      for (const k of [
        'STORAGE_ENDPOINT',
        'STORAGE_ACCESS_KEY_ID',
        'STORAGE_SECRET_ACCESS_KEY',
      ] as const) {
        if (!env[k])
          ctx.addIssue({ code: 'custom', path: [k], message: 'falta con STORAGE_BUCKET' });
      }
    }
    if (env.NODE_ENV !== 'production') return;
    if (env.SESSION_SECRET === DEV_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['SESSION_SECRET'], message: 'falta en producción' });
    }
    if (env.TURNSTILE_SECRET_KEY === TURNSTILE_TEST_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['TURNSTILE_SECRET_KEY'],
        message: 'falta en producción',
      });
    }
  });
export type Config = z.infer<typeof envSchema>;

const ownerSchema = z.object({ DATABASE_URL_OWNER: z.url({ protocol: /^postgres(ql)?$/ }) });

function format(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
}

export function loadDotenv(): void {
  if (existsSync('.env')) process.loadEnvFile('.env');
}

export function parseConfig(env: NodeJS.ProcessEnv): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) throw new Error(`Configuración inválida: ${format(result.error)}`);
  return result.data;
}

/** Las migraciones corren con el rol dueño de las tablas; en el CI alcanza con DATABASE_URL. */
export function parseOwnerUrl(env: NodeJS.ProcessEnv): string {
  const result = ownerSchema.safeParse({
    DATABASE_URL_OWNER: env.DATABASE_URL_OWNER ?? env.DATABASE_URL,
  });
  if (!result.success) throw new Error(`Configuración inválida: ${format(result.error)}`);
  return result.data.DATABASE_URL_OWNER;
}
