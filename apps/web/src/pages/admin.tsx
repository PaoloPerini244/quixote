import { CopyOutlined, LogoutOutlined } from '@ant-design/icons';
import type { PedidoAdmin } from '@quixote/shared';
import {
  App,
  Button,
  Card,
  Flex,
  Form,
  Input,
  Space,
  Table,
  Tag,
  Typography,
  type TableColumnsType,
} from 'antd';
import dayjs from 'dayjs';
import {
  useAdminEntrar,
  useAdminSalir,
  useAdminSesion,
  useAprobar,
  usePedidos,
  useRechazar,
} from '../api/acceso.ts';
import { AppShell } from '../components/app-shell.tsx';
import { AuthCard } from '../components/auth-card.tsx';
import { Handoff, HoldButton, ProgressButton } from '../craft/index.tsx';

/** Panel del dueño de la demo: revisa los pedidos y manda los enlaces de invitación. */
export function Admin() {
  const sesion = useAdminSesion();
  if (sesion.isPending) return null;
  return sesion.data ? <PanelPedidos /> : <EntrarAdmin />;
}

function EntrarAdmin() {
  const entrar = useAdminEntrar();
  const [form] = Form.useForm<{ password: string }>();
  return (
    <AuthCard title="Panel del dueño" footer="Solo para quien administra la demo.">
      <Form
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={({ password }) => {
          entrar.mutate(password, {
            onError: () => {
              form.resetFields();
            },
          });
        }}
      >
        <Form.Item
          label="Contraseña"
          name="password"
          rules={[{ required: true, message: 'Ingresá la contraseña' }]}
          {...(entrar.isError
            ? { validateStatus: 'error' as const, help: entrar.error.message }
            : {})}
        >
          <Input.Password autoComplete="current-password" autoFocus />
        </Form.Item>
        <ProgressButton type="primary" htmlType="submit" block busy={entrar.isPending}>
          Entrar
        </ProgressButton>
      </Form>
    </AuthCard>
  );
}

const estadoTag: Record<PedidoAdmin['estado'], { color: string; texto: string }> = {
  pendiente: { color: 'processing', texto: 'Pendiente' },
  aprobado: { color: 'success', texto: 'Aprobado' },
  rechazado: { color: 'default', texto: 'Rechazado' },
};

function estadoInvitacion(p: PedidoAdmin): string {
  const inv = p.invitacion;
  if (!inv) return '—';
  if (inv.revocadaEl) return 'Revocada';
  if (dayjs(inv.venceEl).isBefore(dayjs())) return 'Vencida';
  const vence = `vence ${dayjs(inv.venceEl).format('D/M HH:mm')}`;
  return inv.usadaEl ? `En uso, ${vence}` : `Sin usar, ${vence}`;
}

function PanelPedidos() {
  const { modal, message } = App.useApp();
  const pedidos = usePedidos(true);
  const aprobar = useAprobar();
  const rechazar = useRechazar();
  const salir = useAdminSalir();

  function mostrarEnlace(enlace: string, nombre: string) {
    modal.success({
      title: `Enlace para ${nombre}`,
      width: 560,
      content: (
        <Flex vertical gap="small">
          <Typography.Text type="secondary">
            Se muestra una sola vez: copialo y mandalo por el canal que quieras. Vence en 7 días.
          </Typography.Text>
          <Typography.Paragraph
            code
            copyable={{ text: enlace, icon: <CopyOutlined aria-label="Copiar el enlace" /> }}
            style={{ wordBreak: 'break-all', marginBottom: 0 }}
            data-testid="enlace-invitacion"
          >
            {enlace}
          </Typography.Paragraph>
        </Flex>
      ),
      okText: 'Listo',
    });
  }

  function confirmarRechazo(p: PedidoAdmin) {
    const dialogo = modal.confirm({
      title: `¿Rechazar el pedido de ${p.nombre}?`,
      content: p.invitacion
        ? 'También se borra su cuenta de ejemplo y deja de andar su enlace.'
        : null,
      footer: (_, { CancelBtn }) => (
        <Space>
          <CancelBtn />
          <HoldButton
            danger
            type="primary"
            onConfirm={() => {
              dialogo.destroy();
              rechazar.mutate(p.id, { onSuccess: () => void message.success('Pedido rechazado') });
            }}
          >
            Mantené para rechazar
          </HoldButton>
        </Space>
      ),
    });
  }

  const columnas: TableColumnsType<PedidoAdmin> = [
    {
      title: 'Persona',
      key: 'persona',
      render: (_, p) => (
        <Flex vertical>
          <Typography.Text strong>{p.nombre}</Typography.Text>
          <Typography.Text type="secondary">{p.email}</Typography.Text>
        </Flex>
      ),
    },
    {
      title: 'Empresa y motivo',
      key: 'empresa',
      responsive: ['md'],
      render: (_, p) => (
        <Flex vertical>
          <Typography.Text>{p.empresa ?? '—'}</Typography.Text>
          {p.mensaje && (
            <Typography.Text
              type="secondary"
              ellipsis={{ tooltip: p.mensaje }}
              style={{ maxWidth: 280 }}
            >
              {p.mensaje}
            </Typography.Text>
          )}
        </Flex>
      ),
    },
    {
      title: 'Pedido',
      dataIndex: 'creadoEl',
      responsive: ['lg'],
      render: (v: string) => dayjs(v).format('D/M/YYYY HH:mm'),
    },
    {
      title: 'Estado',
      key: 'estado',
      render: (_, p) => (
        <Flex vertical gap={2} align="start">
          <Tag color={estadoTag[p.estado].color}>{estadoTag[p.estado].texto}</Tag>
          <Typography.Text type="secondary">{estadoInvitacion(p)}</Typography.Text>
        </Flex>
      ),
    },
    {
      title: 'Acciones',
      key: 'acciones',
      align: 'right',
      render: (_, p) => (
        <Space wrap>
          <Button
            type={p.estado === 'pendiente' ? 'primary' : 'default'}
            loading={aprobar.isPending && aprobar.variables === p.id}
            onClick={() => {
              aprobar.mutate(p.id, {
                onSuccess: ({ enlace }) => {
                  mostrarEnlace(enlace, p.nombre);
                },
              });
            }}
          >
            {p.estado === 'pendiente' ? 'Aprobar' : 'Enlace nuevo'}
          </Button>
          {p.estado !== 'rechazado' && (
            <Button
              danger
              onClick={() => {
                confirmarRechazo(p);
              }}
            >
              Rechazar
            </Button>
          )}
        </Space>
      ),
    },
  ];

  return (
    <AppShell
      context="Panel del dueño"
      guestActions={false}
      actions={
        <Button
          icon={<LogoutOutlined />}
          loading={salir.isPending}
          onClick={() => {
            salir.mutate();
          }}
        >
          Salir
        </Button>
      }
    >
      <Flex vertical gap="large">
        <div>
          <Typography.Title level={2} style={{ marginTop: 0 }}>
            Pedidos de acceso
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
            Al aprobar se genera un enlace que vence en 7 días. La primera vez que se usa crea una
            empresa de ejemplo, que se borra sola al vencer. «Enlace nuevo» reemplaza al anterior.
          </Typography.Paragraph>
        </div>
        <Card styles={{ body: { padding: 0 } }}>
          <Handoff
            loading={pedidos.isPending}
            skeleton={<Table loading columns={columnas} dataSource={[]} />}
          >
            <Table<PedidoAdmin>
              rowKey="id"
              columns={columnas}
              dataSource={pedidos.data ?? []}
              pagination={{ pageSize: 20, hideOnSinglePage: true }}
              locale={{ emptyText: 'Todavía no hay pedidos.' }}
            />
          </Handoff>
        </Card>
      </Flex>
    </AppShell>
  );
}
