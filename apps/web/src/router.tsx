import { Button, Flex, Result, Spin } from 'antd';
import {
  createBrowserRouter,
  Link,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
} from 'react-router';
import { useSesion } from './api/acceso.ts';
import { AppShell } from './components/app-shell.tsx';
import { Avisos } from './components/avisos.tsx';
import { ErroresDeCarga } from './components/errores-de-carga.tsx';
import { SesionActions } from './components/ver-como.tsx';
import { Reveal } from './craft/index.tsx';
import { claveDe, moduloDe, navItemsFor } from './nav.tsx';
import { Admin } from './pages/admin.tsx';
import { Clientes } from './pages/app/clientes.tsx';
import { Comprobante } from './pages/app/comprobante.tsx';
import { Configuracion } from './pages/app/configuracion.tsx';
import { Cuenta } from './pages/app/cuenta.tsx';
import { Equipo } from './pages/app/equipo.tsx';
import { Cobranzas } from './pages/app/cobranzas.tsx';
import { Facturacion } from './pages/app/facturacion.tsx';
import { Finanzas } from './pages/app/finanzas.tsx';
import { ReglaEditor } from './pages/app/reglas/editor.tsx';
import { Automatizaciones } from './pages/app/reglas/lista.tsx';
import { Gastos } from './pages/app/gastos.tsx';
import { Horas } from './pages/app/horas.tsx';
import { Proyecto } from './pages/app/proyecto.tsx';
import { Proyectos } from './pages/app/proyectos.tsx';
import { EnConstruccion } from './pages/en-construccion.tsx';
import { Inicio } from './pages/inicio.tsx';
import { Invitacion } from './pages/invitacion.tsx';
import { PedirAcceso } from './pages/pedir-acceso.tsx';

function PublicLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

/** La cuenta del invitado: sin sesión vuelve a la portada; el menú depende del rol en uso. */
function CuentaLayout() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const sesion = useSesion();

  if (sesion.isPending) {
    return (
      <Flex justify="center" align="center" style={{ minHeight: '100vh' }}>
        <Spin size="large" description="Cargando tu cuenta…" />
      </Flex>
    );
  }
  // La API no contesta: no es lo mismo que no tener sesión.
  if (sesion.isError && !sesion.data) {
    return (
      <Flex justify="center" align="center" style={{ minHeight: '100vh' }}>
        <Result
          status="warning"
          title="No se pudo cargar tu cuenta"
          subTitle="El servidor no responde. Puede estar arrancando: probá de nuevo en unos segundos."
          extra={
            <Button
              type="primary"
              loading={sesion.isFetching}
              onClick={() => void sesion.refetch()}
            >
              Reintentar
            </Button>
          }
        />
      </Flex>
    );
  }
  if (!sesion.data) return <Navigate to="/" replace />;

  const data = sesion.data;
  const modulo = moduloDe(pathname);
  const permitido = !modulo || Boolean(data.permisos[modulo]);
  return (
    <AppShell
      nav={{
        items: navItemsFor(data.permisos),
        selectedKey: claveDe(pathname),
        onSelect: (key) => void navigate(key),
      }}
      context={data.cuenta.nombre}
      actions={
        <>
          <Avisos />
          <SesionActions sesion={data} />
        </>
      }
    >
      <Reveal key={pathname}>
        <ErroresDeCarga />
        {permitido ? (
          <Outlet context={data} />
        ) : (
          <Result
            status="403"
            title="Sin acceso"
            subTitle="El rol en uso no puede ver esta sección."
            extra={
              <Link to="/app">
                <Button type="primary">Ir al inicio</Button>
              </Link>
            }
          />
        )}
      </Reveal>
    </AppShell>
  );
}

export const router = createBrowserRouter([
  {
    element: <PublicLayout />,
    children: [
      { path: '/', element: <Inicio /> },
      { path: '*', element: <EnConstruccion /> },
    ],
  },
  {
    path: '/app',
    element: <CuentaLayout />,
    children: [
      { index: true, element: <Cuenta /> },
      { path: 'clientes', element: <Clientes /> },
      { path: 'proyectos', element: <Proyectos /> },
      { path: 'proyectos/:id', element: <Proyecto /> },
      { path: 'horas', element: <Horas /> },
      { path: 'facturacion', element: <Facturacion /> },
      { path: 'facturacion/:id', element: <Comprobante /> },
      { path: 'cobranzas', element: <Cobranzas /> },
      { path: 'gastos', element: <Gastos /> },
      { path: 'finanzas', element: <Finanzas /> },
      { path: 'automatizaciones', element: <Automatizaciones /> },
      { path: 'automatizaciones/:id', element: <ReglaEditor /> },
      { path: 'configuracion', element: <Configuracion /> },
      { path: 'equipo', element: <Equipo /> },
      { path: '*', element: <EnConstruccion /> },
    ],
  },
  { path: '/pedir-acceso', element: <PedirAcceso /> },
  { path: '/invitacion', element: <Invitacion /> },
  { path: '/admin', element: <Admin /> },
  { path: '/entrar', element: <Navigate to="/pedir-acceso" replace /> },
]);
