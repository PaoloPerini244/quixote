import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import type { Db } from './db/index.js';

/**
 * Almacenamiento de objetos compatible con S3: Neon Storage (decisión 0014). Sin configurarlo
 * (desarrollo, tests y regiones de Neon sin Storage), los archivos quedan dentro de la base.
 */
export interface AlmacenObjetos {
  guardar(clave: string, contenido: Buffer, tipo: string): Promise<void>;
  /** Enlace firmado de 5 minutos para ver el archivo. */
  enlace(clave: string, tipo: string, nombre: string): Promise<string>;
  /** Borra todo lo de una cuenta (sus claves empiezan con su id). Devuelve cuántos objetos. */
  borrarCuenta(tenantId: string): Promise<number>;
}

export interface StorageConfig {
  STORAGE_ENDPOINT: string;
  STORAGE_REGION: string;
  STORAGE_BUCKET: string;
  STORAGE_ACCESS_KEY_ID: string;
  STORAGE_SECRET_ACCESS_KEY: string;
}

const ENLACE_TTL_S = 5 * 60;

export function createS3Almacen(config: StorageConfig): AlmacenObjetos {
  const client = new S3Client({
    region: config.STORAGE_REGION,
    endpoint: config.STORAGE_ENDPOINT,
    credentials: {
      accessKeyId: config.STORAGE_ACCESS_KEY_ID,
      secretAccessKey: config.STORAGE_SECRET_ACCESS_KEY,
    },
    // Neon solo acepta rutas `endpoint/bucket/clave`.
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  return {
    async guardar(clave, contenido, tipo) {
      await client.send(
        new PutObjectCommand({
          Bucket: config.STORAGE_BUCKET,
          Key: clave,
          Body: contenido,
          ContentType: tipo,
        }),
      );
    },
    enlace(clave, tipo, nombre) {
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket: config.STORAGE_BUCKET,
          Key: clave,
          ResponseContentType: tipo,
          ResponseContentDisposition: `inline; filename="${encodeURIComponent(nombre)}"`,
          ResponseCacheControl: 'private, no-store',
        }),
        { expiresIn: ENLACE_TTL_S },
      );
    },
    async borrarCuenta(tenantId) {
      let borrados = 0;
      let desde: string | undefined;
      do {
        const pagina = await client.send(
          new ListObjectsV2Command({
            Bucket: config.STORAGE_BUCKET,
            Prefix: `${tenantId}/`,
            ContinuationToken: desde,
          }),
        );
        for (const { Key } of pagina.Contents ?? []) {
          if (!Key) continue;
          await client.send(new DeleteObjectCommand({ Bucket: config.STORAGE_BUCKET, Key }));
          borrados++;
        }
        desde = pagina.IsTruncated ? pagina.NextContinuationToken : undefined;
      } while (desde);
      return borrados;
    },
  };
}

/** Firmas de los tipos aceptados: no alcanza con el Content-Type que manda el navegador. */
export function tipoReal(contenido: Buffer): string | null {
  const empieza = (...bytes: number[]) => bytes.every((b, i) => contenido[i] === b);
  if (empieza(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (empieza(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (empieza(0x25, 0x50, 0x44, 0x46)) return 'application/pdf';
  if (empieza(0x52, 0x49, 0x46, 0x46) && contenido.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/** Nombre seguro para guardar y mostrar (sin barras ni caracteres raros). */
export const nombreSeguro = (nombre: string, porDefecto: string) =>
  nombre.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 120) || porDefecto;

/**
 * Guarda un archivo de la cuenta: en Neon Storage si está configurado (`carpeta` agrupa las
 * claves) y, si no, dentro de la base. Corre en la transacción de la cuenta.
 */
export async function guardarArchivo(
  trx: Db,
  almacen: AlmacenObjetos | null,
  dueno: { tenantId: string; usuarioId: string },
  carpeta: string,
  archivo: { nombre: string; tipo: string; contenido: Buffer },
): Promise<string> {
  const clave = almacen ? `${dueno.tenantId}/${carpeta}/${randomUUID()}` : null;
  if (almacen && clave) await almacen.guardar(clave, archivo.contenido, archivo.tipo);
  const { id } = await trx
    .insertInto('archivos')
    .values({
      tenant_id: dueno.tenantId,
      nombre: archivo.nombre,
      tipo: archivo.tipo,
      tamano: archivo.contenido.length,
      clave,
      contenido: clave ? null : archivo.contenido,
      creado_por: dueno.usuarioId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}
