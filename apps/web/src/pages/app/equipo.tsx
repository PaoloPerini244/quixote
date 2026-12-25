import { ROL_NOMBRE, type MiembroEquipo, type Sesion } from '@quixote/shared';
import { Card, Flex, Table, Tag, Typography, type TableColumnsType } from 'antd';
import { useOutletContext } from 'react-router';
import { useEquipo } from '../../api/acceso.ts';
import { Handoff } from '../../craft/index.tsx';

const columnas: TableColumnsType<MiembroEquipo> = [
  { title: 'Nombre', dataIndex: 'nombre' },
  { title: 'Mail', dataIndex: 'email', responsive: ['sm'] },
  {
    title: 'Rol',
    dataIndex: 'rol',
    render: (rol: MiembroEquipo['rol']) => (
      <Tag color={rol === 'duenio' ? 'processing' : 'default'}>{ROL_NOMBRE[rol]}</Tag>
    ),
  },
];

/** Usuarios de la cuenta, uno por rol. Lo ven el Dueño y el Administrador. */
export function Equipo() {
  const sesion = useOutletContext<Sesion>();
  const equipo = useEquipo(Boolean(sesion.permisos.equipo));
  return (
    <Flex vertical gap="large">
      <div>
        <Typography.Title level={2} style={{ marginTop: 0 }}>
          Equipo
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
          Las personas de tu empresa de ejemplo, una por cada rol.
        </Typography.Paragraph>
      </div>
      <Card styles={{ body: { padding: 0 } }}>
        <Handoff
          loading={equipo.isPending}
          skeleton={<Table loading columns={columnas} dataSource={[]} />}
        >
          <Table<MiembroEquipo>
            rowKey="id"
            columns={columnas}
            dataSource={equipo.data ?? []}
            pagination={false}
          />
        </Handoff>
      </Card>
    </Flex>
  );
}
