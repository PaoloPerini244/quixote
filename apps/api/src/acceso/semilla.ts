import type { Rol } from '@quixote/shared';

/**
 * Equipo de ejemplo de cada cuenta de invitado: uno por rol, para «ver como». El Dueño es el
 * invitado mismo. Los módulos de los hitos siguientes suman acá sus datos de ejemplo.
 */
export const EQUIPO_DE_EJEMPLO: { nombre: string; email: string; rol: Exclude<Rol, 'duenio'> }[] = [
  { nombre: 'Lucía Fernández', email: 'lucia@ejemplo.com', rol: 'administrador' },
  { nombre: 'Martín Gómez', email: 'martin@ejemplo.com', rol: 'finanzas' },
  { nombre: 'Sofía Herrera', email: 'sofia@ejemplo.com', rol: 'lider' },
  { nombre: 'Tomás Rivas', email: 'tomas@ejemplo.com', rol: 'miembro' },
  { nombre: 'Valentina Ruiz', email: 'valentina@ejemplo.com', rol: 'compras' },
  { nombre: 'Estudio Contable Paz', email: 'contador@ejemplo.com', rol: 'contador' },
  { nombre: 'Diego Morales', email: 'diego@ejemplo.com', rol: 'lectura' },
];
