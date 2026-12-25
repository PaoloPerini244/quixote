import { MenuOutlined, MoonOutlined, SunOutlined } from '@ant-design/icons';
import {
  Button,
  Drawer,
  Flex,
  Grid,
  Layout,
  Menu,
  Segmented,
  Typography,
  theme,
  type MenuProps,
} from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useThemeMode } from '../theme-mode.tsx';
import type { ThemeMode } from '../theme.ts';

type MenuItems = NonNullable<MenuProps['items']>;

export interface ShellNav {
  items: MenuItems;
  selectedKey: string;
  onSelect: (key: string) => void;
}

interface AppShellProps {
  children: ReactNode;
  /** Menú lateral (panel del negocio o zona de la persona). Sin menú, solo el header. */
  nav?: ShellNav;
  /** Lo que va al lado del logo, por ejemplo el nombre del negocio. */
  context?: ReactNode;
  /** Ancho máximo del contenido; `false` para usar todo el ancho. */
  maxWidth?: number | false;
  /** Botón «Pedir acceso» sin sesión; las pantallas de cuenta ya tienen el suyo. */
  guestActions?: boolean;
  /** Acciones de la sesión en el header (ver como, salir). */
  actions?: ReactNode;
}

/**
 * Marco común de todas las pantallas, con la estética de Doctainer: header claro de 48 px con el
 * logo y el menú de usuario, menú lateral con íconos en escritorio y un cajón en celular.
 */
export function AppShell({
  children,
  nav,
  context,
  maxWidth = 1200,
  guestActions = true,
  actions,
}: AppShellProps) {
  const { token } = theme.useToken();
  const isMobile = Grid.useBreakpoint().md === false;
  const [drawerOpen, setDrawerOpen] = useState(false);

  const menu = nav && (
    <Menu
      mode="inline"
      selectedKeys={[nav.selectedKey]}
      items={nav.items}
      onClick={({ key }) => {
        setDrawerOpen(false);
        nav.onSelect(key);
      }}
      style={{ paddingBlock: 8 }}
    />
  );

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        {nav && isMobile && (
          <Button
            type="text"
            icon={<MenuOutlined />}
            aria-label="Abrir el menú"
            onClick={() => {
              setDrawerOpen(true);
            }}
          />
        )}
        <Link
          to="/"
          style={{
            color: token.colorPrimary,
            fontWeight: 700,
            fontSize: 17,
            textDecoration: 'none',
            flexShrink: 0,
          }}
        >
          Quixote
        </Link>
        <Flex align="center" style={{ flex: 1, minWidth: 0 }}>
          {context && (
            <Typography.Text strong ellipsis style={{ marginInlineStart: 4 }}>
              <span style={{ color: token.colorTextTertiary, marginInlineEnd: 8 }}>/</span>
              {context}
            </Typography.Text>
          )}
        </Flex>
        <ThemeSwitch />
        {actions}
        {guestActions && !actions && <GuestActions />}
      </Layout.Header>
      <Layout hasSider={!!nav && !isMobile}>
        {nav && !isMobile && (
          <Layout.Sider
            theme="light"
            width={232}
            style={{
              position: 'sticky',
              top: 48,
              height: 'calc(100vh - 48px)',
              overflowY: 'auto',
              borderRight: `1px solid ${token.colorBorderSecondary}`,
            }}
          >
            {menu}
          </Layout.Sider>
        )}
        <Layout.Content style={{ padding: isMobile ? 16 : 24, minWidth: 0 }}>
          <div style={maxWidth ? { maxWidth, margin: '0 auto' } : undefined}>{children}</div>
        </Layout.Content>
      </Layout>
      <Layout.Footer style={{ textAlign: 'center', padding: '12px 16px' }}>
        <Typography.Text type="secondary">
          Quixote · ERP de servicios · demo con acceso por invitación
        </Typography.Text>
      </Layout.Footer>
      {nav && isMobile && (
        <Drawer
          placement="left"
          size={280}
          title="Menú"
          open={drawerOpen}
          onClose={() => {
            setDrawerOpen(false);
          }}
          styles={{ body: { padding: 0, background: token.colorBgLayout } }}
        >
          {menu}
        </Drawer>
      )}
    </Layout>
  );
}

/** Sol y luna: modo día o noche. */
function ThemeSwitch() {
  const { mode, setMode } = useThemeMode();
  return (
    <Segmented<ThemeMode>
      size="small"
      aria-label="Modo de color"
      value={mode}
      onChange={setMode}
      options={[
        { value: 'light', icon: <SunOutlined aria-label="Modo día" />, tooltip: 'Modo día' },
        { value: 'dark', icon: <MoonOutlined aria-label="Modo noche" />, tooltip: 'Modo noche' },
      ]}
      // A la derecha aunque no haya contexto (el Flex vacío no ocupa lugar).
      style={{ flexShrink: 0, marginInlineStart: 'auto' }}
    />
  );
}

/** Sin sesión: la demo es con permiso del dueño, así que se pide acceso. */
function GuestActions() {
  const navigate = useNavigate();
  return (
    <Button type="primary" onClick={() => void navigate('/pedir-acceso')}>
      Pedir acceso
    </Button>
  );
}
