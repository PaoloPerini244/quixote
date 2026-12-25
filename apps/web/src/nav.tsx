import {
  AuditOutlined,
  BankOutlined,
  BarChartOutlined,
  ClockCircleOutlined,
  FileTextOutlined,
  HomeOutlined,
  ProjectOutlined,
  SettingOutlined,
  ShoppingCartOutlined,
  SolutionOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import type { Modulo, Permisos } from '@quixote/shared';
import type { MenuProps } from 'antd';
import type { ReactNode } from 'react';

interface NavItem {
  key: string;
  icon: ReactNode;
  label: string;
  /** Sin módulo, lo ve cualquier rol. */
  modulo?: Modulo;
  /** Si hace falta poder editar el módulo (no alcanza con verlo). */
  editar?: boolean;
}

/** Módulos del ERP; los que todavía no tienen pantalla muestran «en construcción». */
const items: NavItem[] = [
  { key: '/app', icon: <HomeOutlined />, label: 'Inicio' },
  { key: '/app/clientes', icon: <SolutionOutlined />, label: 'Clientes', modulo: 'clientes' },
  { key: '/app/proyectos', icon: <ProjectOutlined />, label: 'Proyectos', modulo: 'proyectos' },
  { key: '/app/horas', icon: <ClockCircleOutlined />, label: 'Horas', modulo: 'horas' },
  {
    key: '/app/facturacion',
    icon: <FileTextOutlined />,
    label: 'Facturación',
    modulo: 'facturacion',
  },
  { key: '/app/cobranzas', icon: <WalletOutlined />, label: 'Cobranzas', modulo: 'cobranzas' },
  { key: '/app/gastos', icon: <AuditOutlined />, label: 'Gastos', modulo: 'gastos' },
  { key: '/app/finanzas', icon: <BankOutlined />, label: 'Finanzas', modulo: 'finanzas' },
  { key: '/app/compras', icon: <ShoppingCartOutlined />, label: 'Compras', modulo: 'compras' },
  { key: '/app/reportes', icon: <BarChartOutlined />, label: 'Reportes', modulo: 'reportes' },
  { key: '/app/equipo', icon: <TeamOutlined />, label: 'Equipo', modulo: 'equipo' },
  {
    key: '/app/automatizaciones',
    icon: <ThunderboltOutlined />,
    label: 'Automatizaciones',
    modulo: 'configuracion',
    editar: true,
  },
  {
    key: '/app/configuracion',
    icon: <SettingOutlined />,
    label: 'Configuración',
    modulo: 'configuracion',
  },
];

/** El menú muestra solo los módulos que el rol (o el de «ver como») puede ver. */
export function navItemsFor(permisos: Permisos): NonNullable<MenuProps['items']> {
  return items
    .filter((i) => !i.modulo || (i.editar ? permisos[i.modulo] === 'editar' : permisos[i.modulo]))
    .map(({ key, icon, label }) => ({ key, icon, label }));
}

/** Ítem del menú de una ruta: `/app/proyectos/123` es de «Proyectos». */
export function claveDe(pathname: string): string {
  const item = items.find((i) => i.key !== '/app' && pathname.startsWith(`${i.key}/`));
  return item?.key ?? pathname;
}

/** Módulo de una ruta de la app, para no mostrar una pantalla que el rol no puede ver. */
export function moduloDe(pathname: string): Modulo | undefined {
  return items.find((i) => i.key === claveDe(pathname))?.modulo;
}
