import {
  DIAS_DEMO,
  PEDIDOS_POR_DIA,
  PERMISOS,
  type MiembroEquipo,
  type PedidoAcceso,
  type PedidoAdmin,
  type Rol,
  type Sesion,
} from '@quixote/shared';
import { sql } from 'kysely';
import { enterTenant, withTenant, type Db } from '../db/index.js';
import { AppError } from '../http/errors.js';
import { sembrarReglas } from '../motor/semilla.js';
import { sembrarNegocio } from '../negocio/semilla.js';
import { EQUIPO_DE_EJEMPLO } from './semilla.js';
import { hashSecret, newToken } from './tokens.js';

const DIA_MS = 24 * 60 * 60 * 1000;
/** La sesión del dueño en /admin dura 12 horas. */
const SESION_ADMIN_MS = 12 * 60 * 60 * 1000;

/** Sesión ya validada: lo que la API necesita para decidir. */
export type SesionActiva =
  | { id: string; tipo: 'admin' }
  | {
      id: string;
      tipo: 'invitado';
      tenantId: string;
      usuarioId: string;
      viendoComoId: string | null;
    };

export interface NuevaSesion {
  token: string;
  venceEl: Date;
}

/** Acceso a la demo: pedidos, invitaciones, cuentas de ejemplo y sesiones. */
export function createAccesoService(
  db: Db,
  secret: string,
  /** Se llama con las cuentas ya borradas de la base, para sacar también sus archivos. */
  alBorrarCuentas: (tenantIds: string[]) => Promise<void> = () => Promise.resolve(),
) {
  const hash = (value: string) => hashSecret(secret, value);

  async function crearSesion(datos: {
    tipo: 'admin' | 'invitado';
    venceEl: Date;
    tenantId?: string;
    usuarioId?: string;
  }): Promise<NuevaSesion> {
    const token = newToken();
    await db
      .insertInto('sesiones')
      .values({
        token_hash: hash(token),
        tipo: datos.tipo,
        tenant_id: datos.tenantId ?? null,
        usuario_id: datos.usuarioId ?? null,
        viendo_como_id: null,
        vence_el: datos.venceEl,
      })
      .execute();
    return { token, venceEl: datos.venceEl };
  }

  /** Borra las cuentas de ejemplo (todo lo suyo cae en cascada) y deja revocadas sus invitaciones. */
  async function borrarCuentas(trx: Db, pedidoId: string): Promise<string[]> {
    const invitaciones = await trx
      .updateTable('invitaciones')
      .set({ revocada_el: sql<Date>`coalesce(revocada_el, now())` })
      .where('pedido_id', '=', pedidoId)
      .returning('tenant_id')
      .execute();
    const tenants = invitaciones.flatMap((i) => (i.tenant_id ? [i.tenant_id] : []));
    if (tenants.length > 0) await trx.deleteFrom('tenants').where('id', 'in', tenants).execute();
    return tenants;
  }

  return {
    /** Formulario público: como mucho PEDIDOS_POR_DIA por IP en 24 horas. */
    async crearPedido(pedido: Omit<PedidoAcceso, 'turnstileToken'>, ip: string): Promise<void> {
      const ipHash = hash(`ip:${ip}`);
      const { cantidad } = await db
        .selectFrom('pedidos_acceso')
        .select((eb) => eb.fn.countAll<string>().as('cantidad'))
        .where('ip_hash', '=', ipHash)
        .where('creado_el', '>', sql<Date>`now() - interval '1 day'`)
        .executeTakeFirstOrThrow();
      if (Number(cantidad) >= PEDIDOS_POR_DIA) {
        throw new AppError(429, 'demasiados_pedidos', 'Ya recibimos tus pedidos de hoy.');
      }
      await db
        .insertInto('pedidos_acceso')
        .values({
          nombre: pedido.nombre,
          email: pedido.email.toLowerCase(),
          empresa: pedido.empresa || null,
          mensaje: pedido.mensaje || null,
          ip_hash: ipHash,
        })
        .execute();
    },

    async listarPedidos(): Promise<PedidoAdmin[]> {
      const pedidos = await db
        .selectFrom('pedidos_acceso')
        .selectAll()
        .orderBy('creado_el', 'desc')
        .limit(200)
        .execute();
      const invitaciones = pedidos.length
        ? await db
            .selectFrom('invitaciones')
            .select(['id', 'pedido_id', 'vence_el', 'usada_el', 'revocada_el'])
            .where(
              'pedido_id',
              'in',
              pedidos.map((p) => p.id),
            )
            .orderBy('creado_el', 'asc')
            .execute()
        : [];
      // La última invitación de cada pedido (un enlace nuevo revoca los anteriores).
      const ultima = new Map(invitaciones.map((i) => [i.pedido_id, i]));
      return pedidos.map((p) => {
        const inv = ultima.get(p.id);
        return {
          id: p.id,
          nombre: p.nombre,
          email: p.email,
          empresa: p.empresa,
          mensaje: p.mensaje,
          estado: p.estado,
          creadoEl: p.creado_el.toISOString(),
          invitacion: inv
            ? {
                id: inv.id,
                venceEl: inv.vence_el.toISOString(),
                usadaEl: inv.usada_el?.toISOString() ?? null,
                revocadaEl: inv.revocada_el?.toISOString() ?? null,
              }
            : null,
        };
      });
    },

    /**
     * Aprueba un pedido y devuelve el token de la invitación (se muestra una sola vez). Si ya tenía
     * una, la revoca y borra su cuenta de ejemplo: sirve para mandar un enlace nuevo.
     */
    async aprobar(pedidoId: string): Promise<{ token: string; venceEl: Date }> {
      const { borradas, ...invitacion } = await db.transaction().execute(async (trx) => {
        const pedido = await trx
          .updateTable('pedidos_acceso')
          .set({ estado: 'aprobado' })
          .where('id', '=', pedidoId)
          .returning('id')
          .executeTakeFirst();
        if (!pedido) throw new AppError(404, 'pedido_no_existe', 'No existe ese pedido.');
        const borradas = await borrarCuentas(trx, pedidoId);
        const token = newToken();
        const venceEl = new Date(Date.now() + DIAS_DEMO * DIA_MS);
        await trx
          .insertInto('invitaciones')
          .values({
            pedido_id: pedidoId,
            token_hash: hash(token),
            vence_el: venceEl,
            usada_el: null,
            revocada_el: null,
            tenant_id: null,
          })
          .execute();
        return { token, venceEl, borradas };
      });
      await alBorrarCuentas(borradas);
      return invitacion;
    },

    /** Rechaza el pedido; si estaba aprobado, también corta el acceso. */
    async rechazar(pedidoId: string): Promise<void> {
      const borradas = await db.transaction().execute(async (trx) => {
        const pedido = await trx
          .updateTable('pedidos_acceso')
          .set({ estado: 'rechazado' })
          .where('id', '=', pedidoId)
          .returning('id')
          .executeTakeFirst();
        if (!pedido) throw new AppError(404, 'pedido_no_existe', 'No existe ese pedido.');
        return borrarCuentas(trx, pedidoId);
      });
      await alBorrarCuentas(borradas);
    },

    /**
     * Entra con el enlace de invitación. La primera vez crea la cuenta Empresas de ejemplo (vence
     * junto con la invitación); las siguientes, solo abre otra sesión.
     */
    async canjear(token: string): Promise<NuevaSesion> {
      const { tenantId, usuarioId, venceEl } = await db.transaction().execute(async (trx) => {
        const inv = await trx
          .selectFrom('invitaciones')
          .innerJoin('pedidos_acceso as p', 'p.id', 'invitaciones.pedido_id')
          .select([
            'invitaciones.id',
            'invitaciones.vence_el',
            'invitaciones.tenant_id',
            'p.nombre',
            'p.email',
            'p.empresa',
          ])
          .where('invitaciones.token_hash', '=', hash(token))
          .where('invitaciones.revocada_el', 'is', null)
          .where('invitaciones.vence_el', '>', sql<Date>`now()`)
          .forUpdate()
          .executeTakeFirst();
        if (!inv) {
          throw new AppError(410, 'invitacion_invalida', 'El enlace venció o ya no es válido.');
        }

        let tenantId = inv.tenant_id;
        if (!tenantId) {
          const tenant = await trx
            .insertInto('tenants')
            .values({
              name: inv.empresa ?? `Empresa de ${inv.nombre}`,
              plan: 'empresas',
              demo_vence_el: inv.vence_el,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          tenantId = tenant.id;
          await trx
            .updateTable('invitaciones')
            .set({ tenant_id: tenantId, usada_el: sql<Date>`now()` })
            .where('id', '=', inv.id)
            .execute();
          await enterTenant(trx, tenantId);
          const usuarios = await trx
            .insertInto('usuarios')
            .values([
              { tenant_id: tenantId, nombre: inv.nombre, email: inv.email, rol: 'duenio' },
              ...EQUIPO_DE_EJEMPLO.map((u) => ({ ...u, tenant_id: tenantId as string })),
            ])
            .returning(['id', 'rol'])
            .execute();
          const duenio = usuarios.find((u) => u.rol === 'duenio');
          if (duenio) await sembrarReglas(trx, tenantId, duenio.id);
          await sembrarNegocio(trx, tenantId, usuarios, inv.empresa ?? `Empresa de ${inv.nombre}`);
        } else {
          await enterTenant(trx, tenantId);
        }
        const duenio = await trx
          .selectFrom('usuarios')
          .select('id')
          .where('rol', '=', 'duenio')
          .executeTakeFirstOrThrow();
        return { tenantId, usuarioId: duenio.id, venceEl: inv.vence_el };
      });
      return crearSesion({ tipo: 'invitado', tenantId, usuarioId, venceEl });
    },

    async entrarAdmin(): Promise<NuevaSesion> {
      return crearSesion({ tipo: 'admin', venceEl: new Date(Date.now() + SESION_ADMIN_MS) });
    },

    async buscarSesion(token: string): Promise<SesionActiva | null> {
      const s = await db
        .selectFrom('sesiones')
        .select(['id', 'tipo', 'tenant_id', 'usuario_id', 'viendo_como_id'])
        .where('token_hash', '=', hash(token))
        .where('vence_el', '>', sql<Date>`now()`)
        .executeTakeFirst();
      if (!s) return null;
      if (s.tipo === 'admin') return { id: s.id, tipo: 'admin' };
      if (!s.tenant_id || !s.usuario_id) return null;
      return {
        id: s.id,
        tipo: 'invitado',
        tenantId: s.tenant_id,
        usuarioId: s.usuario_id,
        viendoComoId: s.viendo_como_id,
      };
    },

    async cerrarSesion(id: string): Promise<void> {
      await db.deleteFrom('sesiones').where('id', '=', id).execute();
    },

    /** Rol con el que se decide cada permiso: el de «ver como», si hay. */
    async rolEfectivo(s: Extract<SesionActiva, { tipo: 'invitado' }>): Promise<Rol> {
      return withTenant(db, s.tenantId, async (trx) => {
        const u = await trx
          .selectFrom('usuarios')
          .select('rol')
          .where('id', '=', s.viendoComoId ?? s.usuarioId)
          .executeTakeFirst();
        if (!u) throw new AppError(401, 'sin_sesion', 'La sesión ya no es válida.');
        return u.rol;
      });
    },

    async describirSesion(s: Extract<SesionActiva, { tipo: 'invitado' }>): Promise<Sesion> {
      return withTenant(db, s.tenantId, async (trx) => {
        const cuenta = await trx
          .selectFrom('tenants')
          .select(['id', 'name', 'plan', 'demo_vence_el'])
          .where('id', '=', s.tenantId)
          .executeTakeFirstOrThrow();
        const usuarios = await trx
          .selectFrom('usuarios')
          .select(['id', 'nombre', 'email', 'rol'])
          .where('id', 'in', [s.usuarioId, s.viendoComoId ?? s.usuarioId])
          .execute();
        const usuario = usuarios.find((u) => u.id === s.usuarioId);
        const viendo = usuarios.find((u) => u.id === (s.viendoComoId ?? s.usuarioId)) ?? usuario;
        if (!usuario || !viendo)
          throw new AppError(401, 'sin_sesion', 'La sesión ya no es válida.');
        return {
          usuario,
          viendoComo: { id: viendo.id, nombre: viendo.nombre, rol: viendo.rol },
          cuenta: { id: cuenta.id, nombre: cuenta.name, plan: cuenta.plan },
          venceEl: (cuenta.demo_vence_el ?? new Date()).toISOString(),
          permisos: PERMISOS[viendo.rol],
        };
      });
    },

    /** «Ver como» un rol: solo el Dueño, con el usuario de ejemplo de ese rol. `null` vuelve a él. */
    async verComo(
      s: Extract<SesionActiva, { tipo: 'invitado' }>,
      rol: Rol | null,
    ): Promise<string | null> {
      return withTenant(db, s.tenantId, async (trx) => {
        const yo = await trx
          .selectFrom('usuarios')
          .select('rol')
          .where('id', '=', s.usuarioId)
          .executeTakeFirstOrThrow();
        if (yo.rol !== 'duenio') {
          throw new AppError(403, 'sin_permiso', 'Solo el Dueño puede ver como otro rol.');
        }
        let viendoComoId: string | null = null;
        if (rol && rol !== 'duenio') {
          const otro = await trx
            .selectFrom('usuarios')
            .select('id')
            .where('rol', '=', rol)
            .orderBy('creado_el')
            .executeTakeFirst();
          if (!otro) throw new AppError(404, 'rol_sin_usuario', 'No hay un usuario con ese rol.');
          viendoComoId = otro.id;
        }
        await trx
          .updateTable('sesiones')
          .set({ viendo_como_id: viendoComoId })
          .where('id', '=', s.id)
          .execute();
        return viendoComoId;
      });
    },

    async equipo(tenantId: string): Promise<MiembroEquipo[]> {
      return withTenant(db, tenantId, (trx) =>
        trx
          .selectFrom('usuarios')
          .select(['id', 'nombre', 'email', 'rol'])
          .orderBy('creado_el')
          .orderBy('nombre')
          .execute(),
      );
    },

    /** Borra las cuentas de ejemplo vencidas y las sesiones viejas. Corre al arrancar y cada hora. */
    async purgarVencidas(): Promise<{ cuentas: number; sesiones: number }> {
      const cuentas = await db
        .deleteFrom('tenants')
        .where('demo_vence_el', '<', sql<Date>`now()`)
        .returning('id')
        .execute();
      await alBorrarCuentas(cuentas.map((c) => c.id));
      const sesiones = await db
        .deleteFrom('sesiones')
        .where('vence_el', '<', sql<Date>`now()`)
        .executeTakeFirst();
      return {
        cuentas: cuentas.length,
        sesiones: Number(sesiones.numDeletedRows),
      };
    },
  };
}

export type AccesoService = ReturnType<typeof createAccesoService>;
