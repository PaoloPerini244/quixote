import { pedidoAccesoSchema, puede, rolSchema, type Acceso, type Modulo } from '@quixote/shared';
import argon2 from 'argon2';
import {
  Router,
  type CookieOptions,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { z } from 'zod';
import type { AccesoService, SesionActiva } from '../acceso/servicio.js';
import type { TurnstileVerifier } from '../acceso/turnstile.js';
import type { Actor } from '../negocio/servicio.js';
import { AppError } from './errors.js';

export interface AccesoDeps {
  service: AccesoService;
  verifyTurnstile: TurnstileVerifier;
  /** Hash argon2id de la contraseña del dueño; sin él, /admin queda cerrado. */
  ownerPasswordHash: string | undefined;
  /** Para armar el enlace de invitación. */
  webUrl: string;
  /** En producción la cookie lleva `Secure` y el prefijo `__Host-`. */
  secureCookies: boolean;
}

type Invitado = Extract<SesionActiva, { tipo: 'invitado' }>;

/** Sesión de cada pedido, cargada una vez por `cargarSesion` (sin ampliar el tipo de Express). */
const sesiones = new WeakMap<Request, SesionActiva>();
const sesionDe = (req: Request) => sesiones.get(req);

export function invitado(req: Request): Invitado {
  const sesion = sesionDe(req);
  if (sesion?.tipo !== 'invitado') {
    throw new AppError(401, 'sin_sesion', 'Entrá con tu enlace de invitación.');
  }
  return sesion;
}

/** Actor de cada pedido (usuario en uso y su rol), cargado por `permiso`. */
const actores = new WeakMap<Request, Actor>();
/** Nombre del archivo subido (va codificado en una cabecera). */
export function nombreArchivo(req: Request, porDefecto: string): string {
  try {
    return decodeURIComponent(String(req.headers['x-nombre-archivo'] ?? porDefecto));
  } catch {
    throw new AppError(400, 'datos_invalidos', 'El nombre del archivo no es válido.');
  }
}

export function actorDe(req: Request): Actor {
  const actor = actores.get(req);
  if (!actor) throw new AppError(401, 'sin_sesion', 'Entrá con tu enlace de invitación.');
  return actor;
}

/**
 * Permiso por módulo, con el rol de «ver como» si está activo. Deja el actor para `actorDe`.
 * La sesión la carga el router de acceso, que va montado antes que los demás en `/api`.
 */
export function crearPermiso(service: AccesoService) {
  return (modulo: Modulo | null, acceso: Acceso = 'ver'): RequestHandler =>
    async (req, _res, next) => {
      const sesion = invitado(req);
      const rol = await service.rolEfectivo(sesion);
      // Sin módulo: cualquier persona de la cuenta (sus propios avisos, por ejemplo).
      if (modulo && !puede(rol, modulo, acceso)) {
        throw new AppError(403, 'sin_permiso', 'Tu rol no tiene acceso a esta sección.');
      }
      actores.set(req, {
        tenantId: sesion.tenantId,
        usuarioId: sesion.viendoComoId ?? sesion.usuarioId,
        rol,
      });
      next();
    };
}

/** Intentos fallidos de entrar a /admin por IP: 5 cada 15 minutos (un solo proceso en Render). */
const MAX_FALLOS = 5;
const VENTANA_MS = 15 * 60 * 1000;

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key !== name) continue;
    try {
      return decodeURIComponent(rest.join('='));
    } catch {
      return undefined; // Cookie mal codificada: como si no estuviera.
    }
  }
  return undefined;
}

export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError(400, 'datos_invalidos', 'Revisá los datos enviados.');
  return result.data;
}

export function createAccesoRouter(deps: AccesoDeps): Router {
  const { service } = deps;
  const cookieName = deps.secureCookies ? '__Host-quixote' : 'quixote_sesion';
  const cookieBase: CookieOptions = {
    httpOnly: true,
    secure: deps.secureCookies,
    sameSite: 'lax',
    path: '/',
  };
  const fallos = new Map<string, { cantidad: number; desde: number }>();

  function setSession(res: Response, token: string, venceEl: Date) {
    res.cookie(cookieName, token, { ...cookieBase, expires: venceEl });
  }
  // Se borra con los mismos atributos con los que se creó; si no, el navegador la conserva.
  function clearSession(res: Response) {
    res.clearCookie(cookieName, cookieBase);
  }

  const cargarSesion: RequestHandler = async (req, _res, next) => {
    const token = readCookie(req, cookieName);
    if (token) {
      const sesion = await service.buscarSesion(token);
      if (sesion) sesiones.set(req, sesion);
    }
    next();
  };

  const soloAdmin: RequestHandler = (req, _res, next) => {
    if (sesionDe(req)?.tipo !== 'admin') throw new AppError(401, 'sin_sesion', 'Entrá como dueño.');
    next();
  };

  const permiso = crearPermiso(service);
  const router = Router();
  router.use(cargarSesion);

  // --- Público ---
  router.post('/acceso/pedidos', async (req, res) => {
    const { turnstileToken, ...pedido } = parse(pedidoAccesoSchema, req.body);
    if (!(await deps.verifyTurnstile(turnstileToken, req.ip))) {
      throw new AppError(400, 'captcha_invalido', 'No pudimos comprobar que no sos un robot.');
    }
    await service.crearPedido(pedido, req.ip ?? 'desconocida');
    res.status(201).json({ ok: true });
  });

  router.post('/acceso/invitacion', async (req, res) => {
    const { token } = parse(z.object({ token: z.string().min(20).max(200) }), req.body);
    const sesion = await service.canjear(token);
    setSession(res, sesion.token, sesion.venceEl);
    res.status(201).json({ ok: true });
  });

  // --- Sesión del invitado ---
  router.get('/sesion', async (req, res) => {
    res.json(await service.describirSesion(invitado(req)));
  });

  router.delete('/sesion', async (req, res) => {
    const sesion = sesionDe(req);
    if (sesion) await service.cerrarSesion(sesion.id);
    clearSession(res);
    res.status(204).end();
  });

  router.put('/sesion/ver-como', async (req, res) => {
    const { rol } = parse(z.object({ rol: rolSchema.nullable() }), req.body);
    const sesion = invitado(req);
    const viendoComoId = await service.verComo(sesion, rol);
    res.json(await service.describirSesion({ ...sesion, viendoComoId }));
  });

  router.get('/equipo', permiso('equipo'), async (req, res) => {
    res.json(await service.equipo(invitado(req).tenantId));
  });

  // --- Dueño de la demo (/admin) ---
  router.post('/admin/sesion', async (req, res) => {
    if (!deps.ownerPasswordHash) {
      throw new AppError(503, 'admin_sin_configurar', 'Falta OWNER_PASSWORD_HASH en la API.');
    }
    const ip = req.ip ?? 'desconocida';
    const previo = fallos.get(ip);
    if (previo && Date.now() - previo.desde < VENTANA_MS && previo.cantidad >= MAX_FALLOS) {
      res.setHeader('Retry-After', String(Math.ceil(VENTANA_MS / 1000)));
      throw new AppError(429, 'demasiados_intentos', 'Demasiados intentos. Probá más tarde.');
    }
    const { password } = parse(z.object({ password: z.string().min(1).max(256) }), req.body);
    const ok = await argon2.verify(deps.ownerPasswordHash, password).catch(() => false);
    if (!ok) {
      const vigente = previo && Date.now() - previo.desde < VENTANA_MS;
      fallos.set(ip, {
        cantidad: vigente ? previo.cantidad + 1 : 1,
        desde: vigente ? previo.desde : Date.now(),
      });
      throw new AppError(401, 'credenciales', 'La contraseña no es correcta.');
    }
    fallos.delete(ip);
    // Sesión nueva en cada entrada: si había una cookie anterior, se descarta (fijación de sesión).
    const anterior = sesionDe(req);
    if (anterior) await service.cerrarSesion(anterior.id);
    const sesion = await service.entrarAdmin();
    setSession(res, sesion.token, sesion.venceEl);
    res.status(201).json({ ok: true });
  });

  router.get('/admin/sesion', soloAdmin, (_req, res) => {
    res.json({ ok: true });
  });

  router.get('/admin/pedidos', soloAdmin, async (_req, res) => {
    res.json(await service.listarPedidos());
  });

  router.post('/admin/pedidos/:id/invitacion', soloAdmin, async (req, res) => {
    const id = parse(z.uuid(), req.params.id);
    const { token, venceEl } = await service.aprobar(id);
    // El token va en el fragmento (#): no viaja al servidor ni queda en logs ni en el Referer.
    res.status(201).json({ enlace: `${deps.webUrl}/invitacion#${token}`, venceEl });
  });

  router.post('/admin/pedidos/:id/rechazar', soloAdmin, async (req, res) => {
    await service.rechazar(parse(z.uuid(), req.params.id));
    res.status(204).end();
  });

  return router;
}
