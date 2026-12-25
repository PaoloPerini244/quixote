import { describe, expect, it } from 'vitest';
import {
  conciliarSchema,
  leerExtracto,
  leerFecha,
  leerNumero,
  movimientoManualSchema,
  parearExacto,
  proyectarFlujo,
  type Candidato,
} from './finanzas.js';

const uuid = '0b9d6a0e-8f7c-4a43-9a43-5d1f0d2a1b11';

describe('números y fechas de los extractos', () => {
  it('lee los formatos de importe de los bancos', () => {
    expect(leerNumero('1.234,56')).toBe(1234.56);
    expect(leerNumero('1,234.56')).toBe(1234.56);
    expect(leerNumero('-1500')).toBe(-1500);
    expect(leerNumero('(1500,5)')).toBe(-1500.5);
    expect(leerNumero('1500-')).toBe(-1500);
    expect(leerNumero('$ 12.000')).toBe(12000);
    expect(leerNumero('12,5')).toBe(12.5);
    expect(leerNumero('abc')).toBeNull();
    expect(leerNumero('')).toBeNull();
  });

  it('lee fechas argentinas, ISO y de OFX', () => {
    expect(leerFecha('31/12/2026')).toBe('2026-12-31');
    expect(leerFecha('1-2-26')).toBe('2026-02-01');
    expect(leerFecha('2026-12-31')).toBe('2026-12-31');
    expect(leerFecha('20261231120000[-3:ART]')).toBe('2026-12-31');
    expect(leerFecha('31/02/2026')).toBeNull();
    expect(leerFecha('Saldo')).toBeNull();
  });
});

describe('leerExtracto', () => {
  it('lee un CSV con punto y coma, débito y crédito, títulos antes y un pie', () => {
    const csv = [
      'Banco de Ejemplo - Cuenta corriente',
      'Fecha;Concepto;Referencia;Débito;Crédito;Saldo',
      '02/12/2026;"TRANSF RECIBIDA; PANADERIA";123;;181.500,00;1.381.500,00',
      '03/12/2026;COMISION MANTENIMIENTO;;1.850,50;;1.379.649,50',
      '03/12/2026;COMISION MANTENIMIENTO;;1.850,50;;1.377.799,00',
      'Saldo final;;;;;1.377.799,00',
    ].join('\r\n');
    const r = leerExtracto(csv);
    expect(r.formato).toBe('csv');
    expect(r.errores).toEqual([]);
    expect(r.movimientos.map((m) => [m.fecha, m.descripcion, m.importe])).toEqual([
      ['2026-12-02', 'TRANSF RECIBIDA; PANADERIA', 181500],
      ['2026-12-03', 'COMISION MANTENIMIENTO', -1850.5],
      ['2026-12-03', 'COMISION MANTENIMIENTO', -1850.5],
    ]);
    expect(r.movimientos[0]?.referencia).toBe('123');
    // Dos movimientos iguales el mismo día tienen huellas distintas, y repetibles.
    expect(r.movimientos[1]?.huella).not.toBe(r.movimientos[2]?.huella);
    expect(leerExtracto(csv).movimientos.map((m) => m.huella)).toEqual(
      r.movimientos.map((m) => m.huella),
    );
  });

  it('un renglón previo con una fecha no se toma como fila de títulos', () => {
    const r = leerExtracto(
      [
        'Extracto;Fecha de emisión;05/12/2026;Sucursal;Norte;Centro',
        'Fecha;Descripción;Importe',
        '02/12/2026;Transferencia;1.500,00',
      ].join('\n'),
    );
    expect(r.errores).toEqual([]);
    expect(r.movimientos.map((m) => m.importe)).toEqual([1500]);
  });

  it('lee un CSV con coma e importe con signo, y avisa las filas malas', () => {
    const r = leerExtracto(
      'fecha,descripcion,importe\n2026-12-01,Cobro,1500.75\n2026-12-02,Malo,xx\n',
    );
    expect(r.movimientos).toHaveLength(1);
    expect(r.movimientos[0]?.importe).toBe(1500.75);
    expect(r.errores).toEqual(['Línea 3: importe inválido.']);
  });

  it('avisa si faltan columnas', () => {
    expect(leerExtracto('Fecha;Importe\n01/12/2026;10').errores[0]).toMatch(/Descripción/);
  });

  it('lee un OFX SGML sin etiquetas de cierre y usa el FITID como huella', () => {
    const ofx = `OFXHEADER:100\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261202<TRNAMT>181500.00<FITID>A1<NAME>TRANSF PANADERIA
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261203120000<TRNAMT>-1850.50<FITID>A2<NAME>COMISION<MEMO>Mantenimiento</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    const r = leerExtracto(ofx);
    expect(r.formato).toBe('ofx');
    expect(r.movimientos).toEqual([
      {
        fecha: '2026-12-02',
        descripcion: 'TRANSF PANADERIA',
        referencia: null,
        importe: 181500,
        huella: 'ofx:A1',
      },
      {
        fecha: '2026-12-03',
        descripcion: 'COMISION · Mantenimiento',
        referencia: null,
        importe: -1850.5,
        huella: 'ofx:A2',
      },
    ]);
  });
});

describe('parearExacto', () => {
  const c = (
    id: string,
    fecha: string,
    importe: number,
    tipo: Candidato['tipo'] = 'cobro',
  ): Candidato => ({
    tipo,
    id,
    fecha,
    importe,
    descripcion: id,
  });

  it('sugiere la única pareja con mismo importe y fecha cercana', () => {
    const r = parearExacto(
      [
        { id: 'm1', fecha: '2026-12-05', importe: 1000 },
        { id: 'm2', fecha: '2026-12-05', importe: -500 },
        { id: 'm3', fecha: '2026-12-05', importe: 700 },
      ],
      [
        c('c1', '2026-12-03', 1000),
        c('g1', '2026-12-06', -500, 'gasto'),
        c('lejos', '2026-11-20', 700),
        c('signo', '2026-12-05', -1000),
      ],
    );
    expect(r.get('m1')?.sugerencia?.id).toBe('c1');
    expect(r.get('m2')?.sugerencia?.id).toBe('g1');
    expect(r.get('m3')).toEqual({ sugerencia: null, opciones: [] });
  });

  it('elige la más cercana y deja los empates para la persona', () => {
    const r = parearExacto(
      [
        { id: 'm1', fecha: '2026-12-05', importe: 1000 },
        { id: 'm2', fecha: '2026-12-10', importe: 300 },
      ],
      [
        c('cerca', '2026-12-05', 1000),
        c('menos', '2026-12-07', 1000),
        c('a', '2026-12-09', 300),
        c('b', '2026-12-11', 300),
      ],
    );
    expect(r.get('m1')?.sugerencia?.id).toBe('cerca');
    expect(r.get('m1')?.opciones.map((o) => o.id)).toEqual(['cerca', 'menos']);
    expect(r.get('m2')?.sugerencia).toBeNull();
    expect(r.get('m2')?.opciones).toHaveLength(2);
  });

  it('no sugiere el mismo cobro a dos movimientos', () => {
    const r = parearExacto(
      [
        { id: 'm1', fecha: '2026-12-05', importe: 1000 },
        { id: 'm2', fecha: '2026-12-06', importe: 1000 },
      ],
      [c('c1', '2026-12-05', 1000)],
    );
    expect(r.get('m1')?.sugerencia?.id).toBe('c1');
    expect(r.get('m2')?.sugerencia).toBeNull();
  });
});

describe('proyectarFlujo', () => {
  it('lo vencido cae en la primera semana y el saldo se acumula', () => {
    const s = proyectarFlujo(
      '2026-12-01',
      1000,
      [
        { fecha: '2026-11-01', importe: 500 },
        { fecha: '2026-12-09', importe: 200 },
        { fecha: '2027-06-01', importe: 9999 },
      ],
      [{ fecha: '2026-11-30', importe: 100 }],
      3,
    );
    expect(s).toEqual([
      { desde: '2026-12-01', hasta: '2026-12-07', cobros: 500, pagos: 100, saldo: 1400 },
      { desde: '2026-12-08', hasta: '2026-12-14', cobros: 200, pagos: 0, saldo: 1600 },
      { desde: '2026-12-15', hasta: '2026-12-21', cobros: 0, pagos: 0, saldo: 1600 },
    ]);
  });
});

describe('esquemas', () => {
  it('un movimiento no puede ser cero y conciliar pide al menos una pareja', () => {
    expect(
      movimientoManualSchema.safeParse({ fecha: '2026-12-01', descripcion: 'Caja', importe: 0 })
        .success,
    ).toBe(false);
    expect(conciliarSchema.safeParse({ parejas: [{ movimientoId: uuid }] }).success).toBe(false);
    expect(
      conciliarSchema.safeParse({ parejas: [{ movimientoId: uuid, cobros: [uuid] }] }).success,
    ).toBe(true);
  });
});
