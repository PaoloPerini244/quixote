import { PlusOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { RULE_LIMITS, type RuleStatus } from '@quixote/shared';
import {
  Alert,
  App,
  Button,
  Card,
  Flex,
  List,
  Modal,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useSesion } from '../../../api/acceso.ts';
import { useRuleCatalog, useRules, useRuleStatus, type RuleRow } from '../../../api/reglas.ts';
import { ExecutionsTable } from './ejecuciones.tsx';

export const RULE_STATUS_COLOR: Record<RuleStatus, string> = {
  activa: 'success',
  pausada: 'warning',
  inactiva: 'default',
};
export const RULE_STATUS_LABEL: Record<RuleStatus, string> = {
  activa: 'Activa',
  pausada: 'Pausada',
  inactiva: 'Inactiva',
};

/** Elegir una plantilla abre el constructor con la regla ya armada, para revisarla y simularla. */
function Plantillas({ open, onClose }: { open: boolean; onClose: () => void }) {
  const catalog = useRuleCatalog();
  const navigate = useNavigate();
  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      title="Empezar desde una plantilla"
      width={640}
    >
      <List
        loading={catalog.isPending}
        dataSource={catalog.data?.plantillas ?? []}
        renderItem={(p) => (
          <List.Item
            actions={[
              <Button
                key="usar"
                onClick={() => void navigate(`/app/automatizaciones/nueva?plantilla=${p.clave}`)}
              >
                Usar
              </Button>,
            ]}
          >
            <List.Item.Meta title={p.nombre} description={p.descripcion} />
          </List.Item>
        )}
      />
    </Modal>
  );
}

function Reglas() {
  const { message } = App.useApp();
  const session = useSesion();
  const rules = useRules();
  const catalog = useRuleCatalog();
  const status = useRuleStatus();
  const limite = session.data ? RULE_LIMITS[session.data.cuenta.plan].activeRules : null;
  const activas = (rules.data ?? []).filter((r) => r.estado === 'activa').length;
  const etiqueta = (clave: string) => {
    const [tipo, entidad] = clave.includes(':') ? clave.split(':') : ['evento', clave];
    return (
      catalog.data?.disparadores.find((d) =>
        tipo === 'evento'
          ? d.tipo === 'evento' && d.clave === clave
          : d.tipo === tipo && d.entidad === entidad,
      )?.etiqueta ?? clave
    );
  };

  return (
    <Flex vertical gap="middle">
      {limite !== null && (
        <Typography.Text type={activas >= limite ? 'danger' : 'secondary'}>
          {activas} de {limite} reglas activas en tu plan.
        </Typography.Text>
      )}
      {rules.error && <Alert type="error" showIcon title={rules.error.message} />}
      <Table<RuleRow>
        rowKey="id"
        loading={rules.isPending}
        dataSource={rules.data ?? []}
        scroll={{ x: 720 }}
        locale={{ emptyText: 'Todavía no hay reglas. Empezá desde una plantilla.' }}
        columns={[
          {
            title: 'Activa',
            width: 80,
            render: (_, r) => (
              <Switch
                aria-label={`Activar ${r.nombre}`}
                checked={r.estado === 'activa'}
                loading={status.isPending && status.variables.id === r.id}
                onChange={(on) => {
                  status.mutate(
                    { id: r.id, estado: on ? 'activa' : 'inactiva' },
                    {
                      onSuccess: ({ canceladas }) =>
                        void message.success(
                          on
                            ? 'Regla activa: actúa sobre lo que pase desde ahora'
                            : `Regla desactivada${canceladas ? ` (${String(canceladas)} en curso canceladas)` : ''}`,
                        ),
                      onError: (e) => void message.error(e.message),
                    },
                  );
                }}
              />
            ),
          },
          {
            title: 'Regla',
            dataIndex: 'nombre',
            render: (n: string, r) => <Link to={`/app/automatizaciones/${r.id}`}>{n}</Link>,
          },
          { title: 'Cuando', dataIndex: 'disparador', render: etiqueta },
          {
            title: 'Estado',
            dataIndex: 'estado',
            render: (s: RuleStatus) => (
              <Tag color={RULE_STATUS_COLOR[s]}>{RULE_STATUS_LABEL[s]}</Tag>
            ),
          },
          { title: 'Corridas (30 días)', dataIndex: 'corridas30d' },
          {
            title: 'Fallas',
            dataIndex: 'fallidas30d',
            render: (n: number) => (n ? <Tag color="error">{n}</Tag> : '0'),
          },
          { title: 'Versión', dataIndex: 'version' },
        ]}
      />
    </Flex>
  );
}

/** Automatizaciones: las reglas de la empresa, su historial y las plantillas. */
export function Automatizaciones() {
  const navigate = useNavigate();
  const [plantillas, setPlantillas] = useState(false);
  return (
    <Flex vertical gap="middle">
      <Flex justify="space-between" align="center" wrap gap="small">
        <Typography.Title level={3} style={{ margin: 0 }}>
          Automatizaciones
        </Typography.Title>
        <Flex gap="small" wrap>
          <Button
            icon={<ThunderboltOutlined />}
            onClick={() => {
              setPlantillas(true);
            }}
          >
            Desde plantilla
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => void navigate('/app/automatizaciones/nueva')}
          >
            Nueva regla
          </Button>
        </Flex>
      </Flex>
      <Card size="small">
        <Typography.Text type="secondary">
          Una regla es: <strong>cuando</strong> pasa algo → <strong>si</strong> se cumple algo →{' '}
          <strong>hacer</strong> algo. Simulala antes de activarla para ver qué haría.
        </Typography.Text>
      </Card>
      <Tabs
        items={[
          { key: 'reglas', label: 'Reglas', children: <Reglas /> },
          { key: 'historial', label: 'Historial de ejecuciones', children: <ExecutionsTable /> },
        ]}
      />
      <Plantillas
        open={plantillas}
        onClose={() => {
          setPlantillas(false);
        }}
      />
    </Flex>
  );
}
