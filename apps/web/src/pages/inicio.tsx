import type { DependencyStatus } from '@quixote/shared';
import { Alert, Button, Card, Descriptions, Flex, Skeleton, Tag, Typography } from 'antd';
import { useNavigate } from 'react-router';
import { useHealth } from '../api/salud.ts';
import { Magnetic } from '../craft/index.tsx';

const statusTag: Record<DependencyStatus, { color: string; text: string }> = {
  ok: { color: 'success', text: 'Funciona' },
  caido: { color: 'error', text: 'No responde' },
  sin_configurar: { color: 'default', text: 'Sin configurar' },
};

function StatusTag({ status }: { status: DependencyStatus }) {
  const { color, text } = statusTag[status];
  return <Tag color={color}>{text}</Tag>;
}

export function Inicio() {
  const { data, isPending, isError } = useHealth();
  const navigate = useNavigate();

  return (
    <Flex vertical gap="large">
      <div>
        <Typography.Title level={1} style={{ marginTop: 0 }}>
          El ERP para quienes venden servicios
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ fontSize: 16, maxWidth: 640 }}>
          Presupuestos, proyectos, horas, facturación, cobranzas, gastos y finanzas en un solo
          lugar. La demo es con permiso: pedí acceso y recibís tu propia empresa de ejemplo por 7
          días, con los 8 roles para recorrerla.
        </Typography.Paragraph>
        <Magnetic>
          <Button type="primary" size="large" onClick={() => void navigate('/pedir-acceso')}>
            Pedir acceso a la demo
          </Button>
        </Magnetic>
      </div>
      <Card title="Estado del sistema" style={{ maxWidth: 520 }}>
        {isPending ? (
          <Skeleton active paragraph={{ rows: 3 }} title={false} />
        ) : isError ? (
          <Alert type="error" showIcon title="No se pudo consultar la API" />
        ) : (
          <Descriptions column={1} size="small">
            <Descriptions.Item label="Base de datos">
              <StatusTag status={data.base} />
            </Descriptions.Item>
            <Descriptions.Item label="Servicio de IA">
              <StatusTag status={data.ia} />
            </Descriptions.Item>
            <Descriptions.Item label="Versión">{data.version}</Descriptions.Item>
          </Descriptions>
        )}
      </Card>
    </Flex>
  );
}
