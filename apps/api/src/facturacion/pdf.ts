import {
  CONDICION_IVA_NOMBRE,
  LEYENDA_DEMO,
  TIPO_COMPROBANTE_NOMBRE,
  numeroComprobante,
  type ComprobanteDetalle,
  type ParteComprobante,
} from '@quixote/shared';
import PDFDocument from 'pdfkit';

const CONDICION_EMISOR: Record<string, string> = {
  monotributo: 'Monotributo',
  responsable_inscripto: 'Responsable inscripto',
};

const condicion = (p: ParteComprobante): string =>
  CONDICION_EMISOR[p.condicionIva] ??
  (CONDICION_IVA_NOMBRE as Record<string, string | undefined>)[p.condicionIva] ??
  p.condicionIva;

const cuit = (v: string | null) =>
  v ? `${v.slice(0, 2)}-${v.slice(2, 10)}-${v.slice(10)}` : 'Sin CUIT';

function dinero(n: number, moneda: string): string {
  const s = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format(n)
    .replace(/\u00a0/g, ' ');
  return `${moneda === 'USD' ? 'US$' : '$'} ${s}`;
}

/** Nombre del archivo: `factura-A-0001-00000023.pdf`. */
export function nombrePdf(c: ComprobanteDetalle): string {
  return `${c.tipo.replace('_', '-')}-${c.letra}-${numeroComprobante(c.puntoVenta, c.numero)}.pdf`;
}

/**
 * PDF del comprobante con la leyenda de demostración (arriba, abajo y de marca de agua). En la
 * B el IVA va incluido en los precios y se informa como «IVA contenido» (Ley 27.743).
 */
export function generarPdf(c: ComprobanteDetalle): Promise<Buffer> {
  const emisor = c.emisor ?? { nombre: '—', cuit: null, domicilio: null, condicionIva: '' };
  const receptor = c.receptor ?? {
    nombre: c.cliente.nombre,
    cuit: null,
    domicilio: null,
    condicionIva: '',
  };
  const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: nombrePdf(c) } });
  const partes: Buffer[] = [];
  doc.on('data', (b: Buffer) => partes.push(b));
  const listo = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => {
      resolve(Buffer.concat(partes));
    });
    doc.on('error', reject);
  });

  const izquierda = 48;
  const ancho = doc.page.width - 96;
  const borrador = c.estado === 'borrador';

  // Marca de agua diagonal.
  doc.save();
  doc.rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] });
  doc
    .font('Helvetica-Bold')
    .fontSize(72)
    .fillColor('#4f46e5')
    .fillOpacity(0.07)
    // Más ancho que la página y sin cortes: rotada, la palabra entra entera en la diagonal.
    .text(borrador ? 'BORRADOR' : 'DEMOSTRACIÓN', -doc.page.width / 2, doc.page.height / 2 - 36, {
      width: doc.page.width * 2,
      align: 'center',
      lineBreak: false,
    });
  doc.restore();

  // Leyenda arriba.
  doc.rect(izquierda, 40, ancho, 22).fill('#fef3c7');
  doc
    .fillColor('#78350f')
    .font('Helvetica-Bold')
    .fontSize(8.5)
    .text(LEYENDA_DEMO, izquierda + 8, 47, { width: ancho - 16, align: 'center' });

  // Encabezado: emisor a la izquierda, letra al medio, comprobante a la derecha.
  const top = 78;
  doc
    .fillColor('#111827')
    .font('Helvetica-Bold')
    .fontSize(14)
    .text(emisor.nombre, izquierda, top, {
      width: ancho / 2 - 40,
    });
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#374151')
    .text(`CUIT ${cuit(emisor.cuit)}`)
    .text(emisor.domicilio ?? '')
    .text(condicion(emisor));

  const centro = izquierda + ancho / 2 - 22;
  doc.rect(centro, top, 44, 44).lineWidth(1.2).stroke('#111827');
  doc
    .fillColor('#111827')
    .font('Helvetica-Bold')
    .fontSize(26)
    .text(c.letra, centro, top + 9, { width: 44, align: 'center' });

  const derecha = izquierda + ancho / 2 + 34;
  const anchoDerecha = ancho / 2 - 34;
  doc
    .font('Helvetica-Bold')
    .fontSize(13)
    .text(TIPO_COMPROBANTE_NOMBRE[c.tipo], derecha, top, { width: anchoDerecha, align: 'right' })
    .font('Helvetica')
    .fontSize(10)
    .text(`N.º ${numeroComprobante(c.puntoVenta, c.numero)}`, {
      width: anchoDerecha,
      align: 'right',
    })
    .text(`Fecha: ${c.fecha ?? 'sin emitir'}`, { width: anchoDerecha, align: 'right' });
  if (c.asociado) {
    doc.text(`Asociada a ${c.asociado.numero}`, { width: anchoDerecha, align: 'right' });
  }

  // Receptor.
  let y = top + 78;
  doc
    .moveTo(izquierda, y)
    .lineTo(izquierda + ancho, y)
    .lineWidth(0.6)
    .stroke('#d1d5db');
  y += 10;
  doc
    .fillColor('#111827')
    .font('Helvetica-Bold')
    .fontSize(10)
    .text(`Cliente: ${receptor.nombre}`, izquierda, y)
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#374151')
    .text(
      [`CUIT ${cuit(receptor.cuit)}`, condicion(receptor), receptor.domicilio]
        .filter(Boolean)
        .join(' · '),
    );
  if (c.proyecto) doc.text(`Proyecto: ${c.proyecto.nombre}`);

  // Ítems.
  const incluyeIva = c.letra === 'B';
  const discrimina = c.letra === 'A';
  const cols = discrimina
    ? [
        { t: 'Descripción', w: 0.46, a: 'left' as const },
        { t: 'Cant.', w: 0.1, a: 'right' as const },
        { t: 'Precio unit.', w: 0.16, a: 'right' as const },
        { t: 'IVA', w: 0.1, a: 'right' as const },
        { t: 'Subtotal', w: 0.18, a: 'right' as const },
      ]
    : [
        { t: 'Descripción', w: 0.56, a: 'left' as const },
        { t: 'Cant.', w: 0.1, a: 'right' as const },
        { t: 'Precio unit.', w: 0.16, a: 'right' as const },
        { t: 'Subtotal', w: 0.18, a: 'right' as const },
      ];
  const fila = (valores: string[], negrita = false) => {
    let x = izquierda;
    const alto = Math.max(
      ...valores.map((v, i) => doc.heightOfString(v, { width: (cols[i]?.w ?? 0) * ancho - 6 })),
    );
    if (y + alto > doc.page.height - 120) {
      doc.addPage();
      y = 60;
    }
    doc
      .font(negrita ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(9)
      .fillColor('#111827');
    valores.forEach((v, i) => {
      const col = cols[i];
      if (!col) return;
      doc.text(v, x + 3, y, { width: col.w * ancho - 6, align: col.a });
      x += col.w * ancho;
    });
    y += alto + 6;
  };
  y = doc.y + 16;
  doc.rect(izquierda, y - 4, ancho, 18).fill('#f3f4f6');
  fila(
    cols.map((col) => col.t),
    true,
  );
  for (const it of c.items) {
    const factor = incluyeIva ? 1 + it.alicuotaIva / 100 : 1;
    const valores = [
      it.descripcion,
      String(it.cantidad),
      dinero(it.precioUnitario * factor, c.moneda),
    ];
    if (discrimina) valores.push(`${String(it.alicuotaIva)} %`);
    valores.push(dinero(incluyeIva ? it.neto + it.iva : it.neto, c.moneda));
    fila(valores);
  }

  // Totales.
  y += 6;
  doc
    .moveTo(izquierda, y)
    .lineTo(izquierda + ancho, y)
    .lineWidth(0.6)
    .stroke('#d1d5db');
  y += 10;
  const total = (etiqueta: string, valor: number, negrita = false) => {
    doc
      .font(negrita ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(negrita ? 12 : 10)
      .fillColor('#111827')
      .text(etiqueta, izquierda + ancho * 0.5, y, { width: ancho * 0.3, align: 'right' })
      .text(dinero(valor, c.moneda), izquierda + ancho * 0.8, y, {
        width: ancho * 0.2,
        align: 'right',
      });
    y += negrita ? 20 : 16;
  };
  if (discrimina) {
    total('Neto gravado', c.neto);
    total('IVA', c.iva);
  }
  total('Total', c.total, true);
  if (incluyeIva && c.iva > 0) {
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#374151')
      .text(
        `Régimen de transparencia fiscal al consumidor (Ley 27.743): IVA contenido ${dinero(c.iva, c.moneda)}.`,
        izquierda,
        y,
        { width: ancho, align: 'right' },
      );
    y += 16;
  }
  if (c.observaciones) {
    doc
      .font('Helvetica-Oblique')
      .fontSize(9)
      .fillColor('#374151')
      .text(c.observaciones, izquierda, y + 6, { width: ancho });
  }

  // Leyenda abajo.
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor('#6b7280')
    .text(LEYENDA_DEMO, izquierda, doc.page.height - 70, { width: ancho, align: 'center' });

  doc.end();
  return listo;
}
