import { describe, expect, it } from 'vitest';
import { PERMISOS, ROLES, puede } from './acceso.js';

describe('permisos por rol', () => {
  it('solo el dueño gestiona la cuenta', () => {
    expect(ROLES.filter((r) => puede(r, 'cuenta', 'editar'))).toEqual(['duenio']);
  });

  it('editar incluye ver, pero ver no alcanza para editar', () => {
    expect(puede('lider', 'proyectos', 'ver')).toBe(true);
    expect(puede('contador', 'facturacion', 'ver')).toBe(true);
    expect(puede('contador', 'facturacion', 'editar')).toBe(false);
  });

  it('el miembro no ve facturación ni montos y solo lectura ve solo reportes', () => {
    expect(puede('miembro', 'facturacion')).toBe(false);
    expect(Object.keys(PERMISOS.lectura)).toEqual(['reportes']);
  });

  it('el equipo lo ven solo el dueño y el administrador', () => {
    expect(ROLES.filter((r) => puede(r, 'equipo'))).toEqual(['duenio', 'administrador']);
  });
});
