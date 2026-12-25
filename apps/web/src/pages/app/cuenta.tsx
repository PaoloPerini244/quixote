import { ROL_NOMBRE, type Sesion } from '@quixote/shared';
import { Alert, Card, Descriptions, Flex, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useOutletContext } from 'react-router';

const MODULO_NOMBRE: Record<string, string> = {
  clientes: 'Clientes',
  proyectos: 'Proyectos',
  horas: 'Horas',
  facturacion: 'Facturación',
  cobranzas: 'Cobranzas',
  gastos: 'Gastos',
  finanzas: 'Finanzas',
  compras: 'Compras',
  reportes: 'Reportes',
  equipo: 'Equipo',
  configuracion: 'Configuración',
  cuenta: 'Plan y cuenta',
};

/** Inicio de la cuenta de ejemplo: a nombre de quién está, cuándo vence y qué ve cada rol. */
export function Cuenta() {
  const sesion = useOutletContext<Sesion>();
  const dias = Math.max(0, dayjs(sesion.venceEl).diff(dayjs(), 'day'));
  const otroRol = sesion.viendoComo.id !== sesion.usuario.id;

  return (
    <Flex vertical gap="large">
      <div>
        <Typography.Title level={2} style={{ marginTop: 0 }}>
          Hola, {sesion.usuario.nombre.split(' ')[0]}
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
          Esta es tu empresa de ejemplo en Quixote. Con «Ver como» (arriba) podés recorrerla con
          cada uno de los 8 roles.
        </Typography.Paragraph>
      </div>
      {otroRol && (
        <Alert
          type="info"
          showIcon
          title={`Estás viendo como ${sesion.viendoComo.nombre} (${ROL_NOMBRE[sesion.viendoComo.rol]})`}
          description="El menú y los permisos son los de ese rol. Volvé a «Dueño» para ver todo."
        />
      )}
      <Card title="Tu cuenta" style={{ maxWidth: 640 }}>
        <Descriptions column={1} size="small">
          <Descriptions.Item label="Empresa">{sesion.cuenta.nombre}</Descriptions.Item>
          <Descriptions.Item label="Plan">
            {sesion.cuenta.plan === 'empresas' ? 'Empresas' : 'Freelancers'}
          </Descriptions.Item>
          <Descriptions.Item label="Vence">
            {dayjs(sesion.venceEl).format('D [de] MMMM, HH:mm')} ·{' '}
            {dias === 0 ? 'hoy' : `en ${String(dias)} ${dias === 1 ? 'día' : 'días'}`}
          </Descriptions.Item>
          <Descriptions.Item label="Rol en uso">
            {ROL_NOMBRE[sesion.viendoComo.rol]}
          </Descriptions.Item>
        </Descriptions>
      </Card>
      <Card title="Qué puede hacer este rol" style={{ maxWidth: 640 }}>
        <Flex wrap gap="small">
          {Object.entries(sesion.permisos).map(([modulo, acceso]) => (
            <Tag key={modulo} color={acceso === 'editar' ? 'processing' : 'default'}>
              {MODULO_NOMBRE[modulo] ?? modulo} · {acceso === 'editar' ? 'edita' : 'solo ve'}
            </Tag>
          ))}
        </Flex>
      </Card>
    </Flex>
  );
}
