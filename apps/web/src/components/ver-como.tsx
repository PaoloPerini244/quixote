import { LogoutOutlined } from '@ant-design/icons';
import { ROL_NOMBRE, ROLES, type Rol, type Sesion } from '@quixote/shared';
import { App, Button, Flex, Grid, Select } from 'antd';
import { useNavigate } from 'react-router';
import { useSalir, useVerComo } from '../api/acceso.ts';

/** Header de la cuenta: «Ver como» cada rol (solo el Dueño) y salir. */
export function SesionActions({ sesion }: { sesion: Sesion }) {
  const verComo = useVerComo();
  const salir = useSalir();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const compacto = Grid.useBreakpoint().sm === false;

  return (
    <Flex gap="small" align="center" style={{ flexShrink: 0 }}>
      {sesion.usuario.rol === 'duenio' && (
        <Select<Rol>
          aria-label="Ver como"
          value={sesion.viendoComo.rol}
          loading={verComo.isPending}
          popupMatchSelectWidth={false}
          style={{ width: compacto ? 132 : 220 }}
          prefix={compacto ? undefined : 'Ver como'}
          options={ROLES.map((rol) => ({ value: rol, label: ROL_NOMBRE[rol] }))}
          onChange={(rol) => {
            verComo.mutate(rol === 'duenio' ? null : rol, {
              onSuccess: () => void navigate('/app'),
              onError: (err) => void message.error(err.message),
            });
          }}
        />
      )}
      <Button
        icon={<LogoutOutlined />}
        aria-label="Salir"
        loading={salir.isPending}
        onClick={() => {
          salir.mutate(undefined, { onSuccess: () => void navigate('/') });
        }}
      >
        {compacto ? null : 'Salir'}
      </Button>
    </Flex>
  );
}
