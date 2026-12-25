import { inicioSemana, sumarDias, type Rol } from '@quixote/shared';
import type { Db } from '../db/index.js';

/**
 * Datos de ejemplo de P0 a P2 para la cuenta de un invitado: empresa, servicios, clientes,
 * presupuestos, proyectos, dos semanas de horas, el talonario 0001 (P3), facturas anteriores con
 * cobros parciales en el talonario 0002 (P4) y gastos en cada estado (P5). Corre dentro de la transacción del canje, ya
 * dentro del tenant. Sofía (líder) lleva dos proyectos con Tomás (miembro); la semana pasada
 * está aprobada y la actual tiene horas enviadas para aprobar y otras en borrador.
 */
export async function sembrarNegocio(
  trx: Db,
  tenantId: string,
  usuarios: { id: string; rol: Rol }[],
  razonSocial: string,
): Promise<void> {
  const t = { tenant_id: tenantId };
  const idDe = (rol: Rol) => usuarios.find((u) => u.rol === rol)?.id ?? null;
  const lider = idDe('lider');
  const miembro = idDe('miembro');
  const hoy = new Date().toISOString().slice(0, 10);
  const lunes = inicioSemana(hoy);
  const lunesPasado = sumarDias(lunes, -7);

  await trx
    .insertInto('empresas')
    .values({
      ...t,
      razon_social: razonSocial,
      cuit: '30712345671',
      domicilio: 'Av. Corrientes 1234, CABA',
      condicion_iva: 'responsable_inscripto',
    })
    .execute();
  await trx
    .insertInto('talonarios')
    .values({ ...t, punto_venta: 1, descripcion: 'Talonario principal' })
    .execute();

  const servicios = await trx
    .insertInto('servicios')
    .values([
      {
        ...t,
        nombre: 'Desarrollo web',
        tarifa_hora: 18000,
        tareas_sugeridas: [
          'Relevamiento',
          'Diseño',
          'Desarrollo',
          'Pruebas',
          'Puesta en producción',
        ],
      },
      {
        ...t,
        nombre: 'Consultoría',
        tarifa_hora: 25000,
        tareas_sugeridas: ['Diagnóstico', 'Informe', 'Presentación'],
      },
      { ...t, nombre: 'Soporte mensual', tarifa_hora: 15000, tareas_sugeridas: ['Soporte'] },
    ])
    .returning(['id', 'nombre'])
    .execute();
  const servicio = (nombre: string) => servicios.find((s) => s.nombre === nombre)?.id ?? null;

  const clientes = await trx
    .insertInto('clientes')
    .values([
      {
        ...t,
        nombre: 'Panadería La Espiga SRL',
        cuit: '30715551239',
        condicion_iva: 'responsable_inscripto',
        email: 'compras@laespiga.com.ar',
      },
      {
        ...t,
        nombre: 'Clínica Dental Sonrisas',
        cuit: '30709876542',
        condicion_iva: 'exento',
        email: 'admin@sonrisas.com.ar',
      },
      {
        ...t,
        nombre: 'Martina López',
        cuit: '27301234568',
        condicion_iva: 'monotributo',
        email: 'martina@estudio.com.ar',
      },
      {
        ...t,
        nombre: 'Logística del Sur SA',
        cuit: '30714443336',
        condicion_iva: 'responsable_inscripto',
        telefono: '11 4555-0101',
      },
      { ...t, nombre: 'Juan Pérez', condicion_iva: 'consumidor_final' },
    ])
    .returning(['id', 'nombre'])
    .execute();
  const cliente = (prefijo: string) => clientes.find((c) => c.nombre.startsWith(prefijo))?.id ?? '';

  // Presupuesto 1 aceptado (originó el proyecto de la panadería); el 2, enviado y esperando.
  const presupuestos = await trx
    .insertInto('presupuestos')
    .values([
      {
        ...t,
        numero: 1,
        cliente_id: cliente('Panadería'),
        titulo: 'Tienda online La Espiga',
        tipo_facturacion: 'horas',
        horas_estimadas: 120,
        servicio_id: servicio('Desarrollo web'),
        estado: 'aceptado',
      },
      {
        ...t,
        numero: 2,
        cliente_id: cliente('Logística'),
        titulo: 'Tablero de envíos',
        tipo_facturacion: 'cerrado',
        horas_estimadas: 60,
        servicio_id: servicio('Desarrollo web'),
        estado: 'enviado',
        valido_hasta: sumarDias(hoy, 15),
      },
    ])
    .returning(['id', 'numero'])
    .execute();
  const [p1, p2] = [
    presupuestos.find((p) => p.numero === 1)?.id ?? '',
    presupuestos.find((p) => p.numero === 2)?.id ?? '',
  ];
  await trx
    .insertInto('presupuesto_items')
    .values([
      {
        ...t,
        presupuesto_id: p1,
        orden: 1,
        descripcion: 'Desarrollo de la tienda',
        cantidad: 120,
        precio_unitario: 18000,
      },
      {
        ...t,
        presupuesto_id: p2,
        orden: 1,
        descripcion: 'Tablero con mapa de envíos',
        cantidad: 1,
        precio_unitario: 950000,
      },
      {
        ...t,
        presupuesto_id: p2,
        orden: 2,
        descripcion: 'Capacitación',
        cantidad: 4,
        precio_unitario: 25000,
      },
    ])
    .execute();

  const proyectos = await trx
    .insertInto('proyectos')
    .values([
      {
        ...t,
        cliente_id: cliente('Panadería'),
        nombre: 'Tienda online La Espiga',
        tipo_facturacion: 'horas',
        presupuesto_horas: 120,
        presupuesto_monto: 2160000,
        tarifa_hora: 18000,
        origen: 'presupuesto',
        presupuesto_id: p1,
        lider_id: lider,
        fecha_inicio: sumarDias(lunes, -28),
        fecha_fin: sumarDias(lunes, 30),
      },
      {
        ...t,
        cliente_id: cliente('Clínica'),
        nombre: 'Turnos online',
        tipo_facturacion: 'hitos',
        presupuesto_horas: 40,
        presupuesto_monto: 800000,
        tarifa_hora: 18000,
        lider_id: lider,
        fecha_inicio: sumarDias(lunes, -14),
      },
      {
        ...t,
        cliente_id: cliente('Martina'),
        nombre: 'Consultoría de procesos',
        tipo_facturacion: 'cerrado',
        presupuesto_horas: 20,
        presupuesto_monto: 500000,
        tarifa_hora: 25000,
      },
    ])
    .returning(['id', 'nombre'])
    .execute();
  const proyecto = (prefijo: string) =>
    proyectos.find((p) => p.nombre.startsWith(prefijo))?.id ?? '';
  const tienda = proyecto('Tienda');
  const turnos = proyecto('Turnos');

  if (miembro) {
    await trx
      .insertInto('proyecto_miembros')
      .values([
        { ...t, proyecto_id: tienda, usuario_id: miembro, tarifa_hora: 15000 },
        { ...t, proyecto_id: turnos, usuario_id: miembro, tarifa_hora: null },
      ])
      .execute();
  }

  const tareas = await trx
    .insertInto('tareas')
    .values([
      ...['Relevamiento', 'Diseño', 'Desarrollo', 'Pruebas', 'Puesta en producción'].map(
        (nombre, i) => ({
          ...t,
          proyecto_id: tienda,
          nombre,
          orden: i + 1,
          hecha: i < 2,
        }),
      ),
      ...['Agenda', 'Recordatorios por mail'].map((nombre, i) => ({
        ...t,
        proyecto_id: turnos,
        nombre,
        orden: i + 1,
      })),
      { ...t, proyecto_id: proyecto('Consultoría'), nombre: 'Diagnóstico', orden: 1 },
    ])
    .returning(['id', 'nombre', 'proyecto_id'])
    .execute();
  const tarea = (proyectoId: string, nombre: string) =>
    tareas.find((x) => x.proyecto_id === proyectoId && x.nombre === nombre)?.id ?? null;

  await trx
    .insertInto('hitos')
    .values([
      {
        ...t,
        proyecto_id: turnos,
        nombre: 'Agenda funcionando',
        monto: 400000,
        fecha: sumarDias(lunes, -2),
        estado: 'cumplido',
      },
      {
        ...t,
        proyecto_id: turnos,
        nombre: 'Recordatorios',
        monto: 400000,
        fecha: sumarDias(lunes, 21),
      },
    ])
    .execute();

  // Horas: semana pasada aprobada; esta semana, el miembro envió unas y tiene otras en borrador.
  type Fila = {
    usuario: string | null;
    proyecto: string;
    tarea: string | null;
    dia: string;
    min: number;
    desc: string;
    estado: 'borrador' | 'enviada' | 'aprobada';
    tarifa: number;
  };
  const filas: Fila[] = [];
  for (let d = 0; d < 5; d++) {
    const dia = sumarDias(lunesPasado, d);
    filas.push({
      usuario: miembro,
      proyecto: tienda,
      tarea: tarea(tienda, 'Desarrollo'),
      dia,
      min: 360,
      desc: 'Catálogo y carrito',
      estado: 'aprobada',
      tarifa: 15000,
    });
    filas.push({
      usuario: lider,
      proyecto: tienda,
      tarea: tarea(tienda, 'Desarrollo'),
      dia,
      min: 240,
      desc: 'Integración de pagos',
      estado: 'aprobada',
      tarifa: 18000,
    });
  }
  for (let d = 0; d < 2; d++) {
    const dia = sumarDias(lunes, d);
    filas.push({
      usuario: miembro,
      proyecto: turnos,
      tarea: tarea(turnos, 'Agenda'),
      dia,
      min: 300,
      desc: 'Pantalla de agenda',
      estado: 'enviada',
      tarifa: 18000,
    });
    filas.push({
      usuario: miembro,
      proyecto: tienda,
      tarea: tarea(tienda, 'Pruebas'),
      dia,
      min: 120,
      desc: 'Pruebas del checkout',
      estado: 'borrador',
      tarifa: 15000,
    });
  }
  await trx
    .insertInto('horas')
    .values(
      filas
        .filter((f): f is Fila & { usuario: string } => f.usuario !== null)
        .map((f) => ({
          ...t,
          usuario_id: f.usuario,
          proyecto_id: f.proyecto,
          tarea_id: f.tarea,
          fecha: f.dia,
          minutos: f.min,
          descripcion: f.desc,
          estado: f.estado,
          tarifa_hora: f.tarifa,
          aprobado_por: f.estado === 'aprobada' ? lider : null,
        })),
    )
    .execute();

  await sembrarCobranzasYGastos(trx, tenantId, {
    razonSocial,
    cliente,
    tienda,
    turnos,
    duenio: idDe('duenio'),
    lider,
    miembro,
    hoy,
  });
  await sembrarFinanzas(trx, tenantId, hoy);
}

/**
 * P4 y P5: cuatro facturas emitidas en un talonario histórico (0002, desactivado, para que la
 * primera factura nueva siga siendo la 0001-00000001), dos recibos y cuatro gastos. Los
 * comprobantes entran como borrador y se emiten después: los ítems de un emitido no se tocan.
 */
async function sembrarCobranzasYGastos(
  trx: Db,
  tenantId: string,
  d: {
    razonSocial: string;
    cliente: (prefijo: string) => string;
    tienda: string;
    turnos: string;
    duenio: string | null;
    lider: string | null;
    miembro: string | null;
    hoy: string;
  },
): Promise<void> {
  const t = { tenant_id: tenantId };
  const dia = (n: number) => sumarDias(d.hoy, n);
  const { id: talonarioId } = await trx
    .insertInto('talonarios')
    .values({ ...t, punto_venta: 2, descripcion: 'Talonario anterior (ejemplo)', activo: false })
    .returning('id')
    .executeTakeFirstOrThrow();
  const clientes = await trx
    .selectFrom('clientes')
    .select(['id', 'nombre', 'cuit', 'domicilio', 'condicion_iva'])
    .execute();
  const emisor = JSON.stringify({
    nombre: d.razonSocial,
    cuit: '30712345671',
    domicilio: 'Av. Corrientes 1234, CABA',
    condicionIva: 'responsable_inscripto',
  });

  const facturas = [
    { cliente: d.cliente('Logística'), letra: 'A', numero: 1, neto: 400000, fecha: dia(-50) },
    { cliente: d.cliente('Clínica'), letra: 'B', numero: 1, neto: 180000, fecha: dia(-80) },
    { cliente: d.cliente('Panadería'), letra: 'A', numero: 2, neto: 150000, fecha: dia(-70) },
    { cliente: d.cliente('Panadería'), letra: 'A', numero: 3, neto: 250000, fecha: dia(-10) },
  ] as const;
  const ids: string[] = [];
  for (const f of facturas) {
    const cl = clientes.find((c) => c.id === f.cliente);
    const iva = Math.round(f.neto * 21) / 100;
    const { id } = await trx
      .insertInto('comprobantes')
      .values({
        ...t,
        tipo: 'factura',
        letra: f.letra,
        talonario_id: talonarioId,
        cliente_id: f.cliente,
        neto: f.neto,
        iva,
        total: f.neto + iva,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('comprobante_items')
      .values({
        ...t,
        comprobante_id: id,
        descripcion: 'Servicios del mes (ejemplo)',
        cantidad: 1,
        precio_unitario: f.neto,
        alicuota_iva: 21,
        neto: f.neto,
        iva,
        orden: 0,
      })
      .execute();
    await trx
      .updateTable('comprobantes')
      .set({
        estado: 'emitido',
        numero: f.numero,
        fecha: f.fecha,
        emisor,
        receptor: JSON.stringify({
          nombre: cl?.nombre ?? '',
          cuit: cl?.cuit ?? null,
          domicilio: cl?.domicilio ?? null,
          condicionIva: cl?.condicion_iva ?? 'consumidor_final',
        }),
        emitido_el: new Date(`${f.fecha}T12:00:00Z`),
      })
      .where('id', '=', id)
      .execute();
    ids.push(id);
  }
  await trx
    .insertInto('numeradores')
    .values([
      { ...t, talonario_id: talonarioId, tipo: 'factura', letra: 'A', ultimo: 3 },
      { ...t, talonario_id: talonarioId, tipo: 'factura', letra: 'B', ultimo: 1 },
    ])
    .execute();

  // Logística pagó la mitad (con retenciones) y Panadería pagó entera la factura vieja.
  const cobros = await trx
    .insertInto('cobros')
    .values([
      {
        ...t,
        numero: 1,
        cliente_id: d.cliente('Panadería'),
        fecha: dia(-45),
        medio: 'transferencia',
        importe: 181500,
        creado_por: d.duenio,
      },
      {
        ...t,
        numero: 2,
        cliente_id: d.cliente('Logística'),
        fecha: dia(-15),
        medio: 'cheque',
        referencia: 'Cheque 00412233',
        importe: 230000,
        retenciones: 12000,
        creado_por: d.duenio,
      },
    ])
    .returning('id')
    .execute();
  await trx
    .insertInto('imputaciones')
    .values([
      { ...t, cobro_id: cobros[0]?.id ?? '', comprobante_id: ids[2] ?? '', importe: 181500 },
      { ...t, cobro_id: cobros[1]?.id ?? '', comprobante_id: ids[0] ?? '', importe: 242000 },
    ])
    .execute();
  await trx
    .insertInto('contadores')
    .values({ ...t, clave: 'recibo', ultimo: 2 })
    .execute();

  if (!d.duenio || !d.lider || !d.miembro) return;
  await trx
    .insertInto('gastos')
    .values([
      {
        ...t,
        fecha: dia(-2),
        proveedor: 'Radio Taxi Plaza',
        descripcion: 'Taxi a la reunión de relevamiento',
        categoria: 'viajes',
        neto: 8500,
        proyecto_id: d.turnos,
        refacturable: true,
        pagado_por: 'empleado',
        usuario_id: d.miembro,
      },
      {
        ...t,
        fecha: dia(-6),
        proveedor: 'Figma',
        descripcion: 'Licencia mensual de Figma',
        categoria: 'software',
        neto: 15000,
        iva: 3150,
        proyecto_id: d.tienda,
        usuario_id: d.lider,
        estado: 'aprobado',
        revisado_por: d.duenio,
        revisado_el: new Date(),
      },
      {
        ...t,
        fecha: dia(-9),
        proveedor: 'Librería Sur',
        cuit: '30712345671',
        descripcion: 'Resmas y tóner',
        categoria: 'oficina',
        neto: 42000,
        iva: 8820,
        usuario_id: d.duenio,
        estado: 'aprobado',
        revisado_por: d.duenio,
        revisado_el: new Date(),
      },
      {
        ...t,
        fecha: dia(-4),
        proveedor: 'Café Martínez',
        descripcion: 'Almuerzo de trabajo con el equipo',
        categoria: 'comidas',
        neto: 12000,
        pagado_por: 'empleado',
        usuario_id: d.miembro,
        estado: 'aprobado',
        revisado_por: d.duenio,
        revisado_el: new Date(),
        reintegro: 'pendiente',
      },
    ])
    .execute();
}

/**
 * P6: un banco con movimientos que parean con la semilla de P4 y P5 (el primer cobro ya
 * conciliado, otro cobro y un gasto con pareja exacta) y tres sin pareja (comisión, impuesto y un
 * cobro sin registrar), más una caja chica.
 */
async function sembrarFinanzas(trx: Db, tenantId: string, hoy: string): Promise<void> {
  const t = { tenant_id: tenantId };
  const dia = (n: number) => sumarDias(hoy, n);
  const [banco, caja] = await trx
    .insertInto('cuentas_fondos')
    .values([
      {
        ...t,
        nombre: 'Banco Galicia · Cuenta corriente',
        tipo: 'banco',
        banco: 'Banco Galicia',
        numero: '0007-123456/7',
        saldo_inicial: 1_250_000,
        fecha_saldo: dia(-60),
      },
      { ...t, nombre: 'Caja chica', tipo: 'caja', saldo_inicial: 50_000, fecha_saldo: dia(-60) },
    ])
    .returning('id')
    .execute();
  if (!banco || !caja) return;
  const movs = await trx
    .insertInto('movimientos')
    .values(
      [
        [dia(-44), 'TRANSF RECIBIDA PANADERIA DON JOSE', 181500],
        [dia(-30), 'COMISION MANTENIMIENTO CUENTA', -1850.5],
        [dia(-13), 'DEPOSITO CHEQUE 00412233', 230000],
        [dia(-8), 'PAGO PROVEEDOR LIBRERIA SUR', -50820],
        [dia(-5), 'IMP LEY 25413 DEB/CRED', -2400],
        [dia(-3), 'TRANSF RECIBIDA VARIOS', 95000],
      ].map(([fecha, descripcion, importe]) => ({
        ...t,
        cuenta_id: banco.id,
        fecha: String(fecha),
        descripcion: String(descripcion),
        importe: Number(importe),
      })),
    )
    .returning(['id', 'importe'])
    .execute();
  await trx
    .insertInto('movimientos')
    .values({
      ...t,
      cuenta_id: caja.id,
      fecha: dia(-10),
      descripcion: 'Café y facturas para la oficina',
      importe: -6400,
    })
    .execute();
  const cobro = await trx
    .selectFrom('cobros')
    .select('id')
    .where('numero', '=', 1)
    .executeTakeFirst();
  const mov = movs.find((m) => m.importe === 181500);
  if (!cobro || !mov) return;
  await trx
    .insertInto('conciliaciones')
    .values({ ...t, movimiento_id: mov.id, cobro_id: cobro.id, importe: 181500 })
    .execute();
  await trx
    .updateTable('movimientos')
    .set({ estado: 'conciliado', automatico: true, conciliado_el: new Date() })
    .where('id', '=', mov.id)
    .execute();
}
