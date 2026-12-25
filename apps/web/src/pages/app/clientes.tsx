import {
  CONDICION_IVA_NOMBRE,
  CONDICIONES_IVA_CLIENTE,
  TIPO_FACTURACION_NOMBRE,
  TIPOS_FACTURACION,
  leerCsvClientes,
  type Cliente,
  type ClienteInput,
  type EstadoPresupuesto,
  type Presupuesto,
  type PresupuestoInput,
  type Sesion,
} from '@quixote/shared';
import { DeleteOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import {
  Alert,
  App,
  Button,
  Card,
  DatePicker,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
  type TableColumnsType,
} from 'antd';
import type { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router';
import { ApiError } from '../../api/http.ts';
import {
  useAceptarPresupuesto,
  useClientes,
  useCrearPresupuesto,
  useEstadoPresupuesto,
  useGuardarCliente,
  useImportarClientes,
  usePresupuestos,
  useServicios,
} from '../../api/negocio.ts';
import { Encabezado } from '../../components/encabezado.tsx';
import { Handoff } from '../../craft/index.tsx';
import { fecha, pesos } from '../../formato.ts';

const ESTADO_PRESUPUESTO: Record<EstadoPresupuesto, { color: string; texto: string }> = {
  borrador: { color: 'default', texto: 'Borrador' },
  enviado: { color: 'processing', texto: 'Enviado' },
  aceptado: { color: 'success', texto: 'Aceptado' },
  rechazado: { color: 'error', texto: 'Rechazado' },
};

function ClienteModal({
  cliente,
  onClose,
}: {
  cliente: Partial<Cliente> | null;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const guardar = useGuardarCliente();
  const [form] = Form.useForm<ClienteInput>();
  return (
    <Modal
      open={cliente !== null}
      title={cliente?.id ? 'Editar cliente' : 'Nuevo cliente'}
      okText="Guardar"
      cancelText="Cancelar"
      confirmLoading={guardar.isPending}
      destroyOnHidden
      onCancel={onClose}
      onOk={() => {
        form.submit();
      }}
    >
      {guardar.error instanceof ApiError && (
        <Alert type="error" showIcon title={guardar.error.message} style={{ marginBottom: 16 }} />
      )}
      <Form<ClienteInput>
        name="cliente"
        form={form}
        layout="vertical"
        preserve={false}
        initialValues={{
          condicionIva: 'consumidor_final',
          ...Object.fromEntries(Object.entries(cliente ?? {}).filter(([, v]) => v !== null)),
        }}
        onFinish={(v) => {
          guardar.mutate(
            { ...v, id: cliente?.id },
            {
              onSuccess: () => {
                onClose();
                void message.success('Cliente guardado');
              },
            },
          );
        }}
      >
        <Form.Item name="nombre" label="Nombre o razón social" rules={[{ required: true, min: 2 }]}>
          <Input />
        </Form.Item>
        <Form.Item name="cuit" label="CUIT">
          <Input inputMode="numeric" placeholder="Opcional" />
        </Form.Item>
        <Form.Item name="condicionIva" label="Condición frente al IVA">
          <Select
            options={CONDICIONES_IVA_CLIENTE.map((c) => ({
              value: c,
              label: CONDICION_IVA_NOMBRE[c],
            }))}
          />
        </Form.Item>
        <Form.Item name="email" label="Mail" rules={[{ type: 'email' }]}>
          <Input />
        </Form.Item>
        <Form.Item name="telefono" label="Teléfono">
          <Input />
        </Form.Item>
        <Form.Item name="domicilio" label="Domicilio" tooltip="Sale impreso en sus facturas">
          <Input maxLength={200} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

/** Importar clientes desde un CSV: se lee en el navegador y se muestra qué filas fallan. */
function ImportarCsv() {
  const { message } = App.useApp();
  const importar = useImportarClientes();
  const [lectura, setLectura] = useState<ReturnType<typeof leerCsvClientes> | null>(null);
  return (
    <>
      <Upload
        accept=".csv,text/csv"
        showUploadList={false}
        beforeUpload={(file) => {
          void file.text().then((t) => {
            setLectura(leerCsvClientes(t));
          });
          return false;
        }}
      >
        <Button icon={<UploadOutlined />}>Importar CSV</Button>
      </Upload>
      <Modal
        open={lectura !== null}
        title="Importar clientes"
        okText={`Importar ${String(lectura?.validos.length ?? 0)}`}
        cancelText="Cancelar"
        okButtonProps={{ disabled: !lectura?.validos.length }}
        confirmLoading={importar.isPending}
        onCancel={() => {
          setLectura(null);
        }}
        onOk={() => {
          if (!lectura) return;
          importar.mutate(lectura.validos, {
            onSuccess: (r) => {
              setLectura(null);
              void message.success(
                `${String(r.importados)} importados${r.salteados ? `, ${String(r.salteados)} con CUIT repetido` : ''}`,
              );
            },
          });
        }}
      >
        <Typography.Paragraph>
          {lectura?.validos.length ?? 0} filas listas para importar. Columnas que se leen: nombre (o
          razón social), CUIT, mail, teléfono, domicilio y condición IVA.
        </Typography.Paragraph>
        {lectura?.errores.map((e) => (
          <Alert
            key={e.linea}
            type="warning"
            showIcon
            title={`Línea ${String(e.linea)}: ${e.mensaje}`}
            style={{ marginBottom: 8 }}
          />
        ))}
      </Modal>
    </>
  );
}

function ListaClientes({ editable }: { editable: boolean }) {
  const clientes = useClientes();
  const [editando, setEditando] = useState<Partial<Cliente> | null>(null);
  const columnas: TableColumnsType<Cliente> = [
    { title: 'Cliente', dataIndex: 'nombre', sorter: (a, b) => a.nombre.localeCompare(b.nombre) },
    {
      title: 'CUIT',
      dataIndex: 'cuit',
      responsive: ['md'],
      render: (c: string | null) => c ?? '—',
    },
    {
      title: 'IVA',
      dataIndex: 'condicionIva',
      responsive: ['lg'],
      render: (c: Cliente['condicionIva']) => CONDICION_IVA_NOMBRE[c],
    },
    {
      title: 'Mail',
      dataIndex: 'email',
      responsive: ['lg'],
      render: (m: string | null) => m ?? '—',
    },
    { title: 'Proyectos', dataIndex: 'proyectos', align: 'right', width: 110 },
    ...(editable
      ? [
          {
            key: 'editar',
            width: 90,
            render: (_: unknown, c: Cliente) => (
              <Button
                type="link"
                onClick={() => {
                  setEditando(c);
                }}
              >
                Editar
              </Button>
            ),
          },
        ]
      : []),
  ];
  return (
    <Flex vertical gap="middle">
      {editable && (
        <Flex gap="small" justify="flex-end">
          <ImportarCsv />
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setEditando({});
            }}
          >
            Nuevo cliente
          </Button>
        </Flex>
      )}
      <Card styles={{ body: { padding: 0 } }}>
        <Handoff loading={clientes.isPending} skeleton={<Table loading columns={columnas} />}>
          <Table<Cliente>
            rowKey="id"
            columns={columnas}
            dataSource={clientes.data ?? []}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
          />
        </Handoff>
      </Card>
      <ClienteModal
        cliente={editando}
        onClose={() => {
          setEditando(null);
        }}
      />
    </Flex>
  );
}

type FormPresupuesto = Omit<PresupuestoInput, 'validoHasta'> & { validoHasta?: Dayjs };

function NuevoPresupuesto({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const clientes = useClientes(open);
  const servicios = useServicios(open);
  const crear = useCrearPresupuesto();
  const [form] = Form.useForm<FormPresupuesto>();
  // Mientras se tipea, los ítems pueden estar incompletos (o no existir todavía).
  const items =
    (Form.useWatch('items', form) as Partial<FormPresupuesto['items'][number]>[] | undefined) ?? [];
  const total = items.reduce((s, i) => s + (i.cantidad ?? 0) * (i.precioUnitario ?? 0), 0);
  return (
    <Modal
      open={open}
      title="Nuevo presupuesto"
      okText="Crear"
      cancelText="Cancelar"
      width={720}
      confirmLoading={crear.isPending}
      destroyOnHidden
      // Sin `preserve={false}`: con Form.List y el doble montaje de StrictMode borraba los
      // valores iniciales de los ítems. Se limpia al cerrar.
      afterClose={() => {
        form.resetFields();
      }}
      onCancel={onClose}
      onOk={() => {
        form.submit();
      }}
    >
      <Form<FormPresupuesto>
        name="presupuesto"
        form={form}
        layout="vertical"
        initialValues={{ tipoFacturacion: 'horas', items: [{ cantidad: 1 }] }}
        onFinish={({ validoHasta, ...v }) => {
          crear.mutate(
            {
              ...v,
              // Un campo de número vaciado queda en null: es lo mismo que sin dato.
              horasEstimadas: v.horasEstimadas ?? undefined,
              validoHasta: validoHasta?.format('YYYY-MM-DD'),
            },
            {
              onSuccess: () => {
                onClose();
                void message.success('Presupuesto creado');
              },
            },
          );
        }}
      >
        <Form.Item name="clienteId" label="Cliente" rules={[{ required: true }]}>
          <Select
            showSearch={{ optionFilterProp: 'label' }}
            loading={clientes.isPending}
            options={(clientes.data ?? []).map((c) => ({ value: c.id, label: c.nombre }))}
          />
        </Form.Item>
        <Form.Item name="titulo" label="Título" rules={[{ required: true, min: 2 }]}>
          <Input />
        </Form.Item>
        <Flex gap="middle" wrap>
          <Form.Item
            name="tipoFacturacion"
            label="Forma de facturar"
            style={{ flex: 1, minWidth: 180 }}
          >
            <Select
              options={TIPOS_FACTURACION.map((t) => ({
                value: t,
                label: TIPO_FACTURACION_NOMBRE[t],
              }))}
            />
          </Form.Item>
          <Form.Item name="servicioId" label="Servicio" style={{ flex: 1, minWidth: 180 }}>
            <Select
              allowClear
              options={(servicios.data ?? []).map((s) => ({ value: s.id, label: s.nombre }))}
            />
          </Form.Item>
          <Form.Item name="horasEstimadas" label="Horas estimadas" style={{ width: 150 }}>
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="validoHasta" label="Válido hasta" style={{ width: 170 }}>
            <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
          </Form.Item>
        </Flex>
        <Typography.Text strong>Ítems</Typography.Text>
        <Form.List name="items">
          {(fields, { add, remove }) => (
            <Flex vertical gap={4} style={{ marginTop: 8 }}>
              {fields.map(({ key, name }) => (
                <Space key={key} align="start" wrap>
                  <Form.Item
                    name={[name, 'descripcion']}
                    rules={[{ required: true, message: 'Falta la descripción' }]}
                  >
                    <Input placeholder="Descripción" style={{ width: 280 }} />
                  </Form.Item>
                  <Form.Item
                    name={[name, 'cantidad']}
                    rules={[{ required: true, message: 'Falta' }]}
                  >
                    <InputNumber min={0.01} placeholder="Cant." style={{ width: 90 }} />
                  </Form.Item>
                  <Form.Item
                    name={[name, 'precioUnitario']}
                    rules={[{ required: true, message: 'Falta' }]}
                  >
                    <InputNumber min={0} prefix="$" placeholder="Precio" style={{ width: 150 }} />
                  </Form.Item>
                  {fields.length > 1 && (
                    <Button
                      aria-label="Quitar ítem"
                      icon={<DeleteOutlined />}
                      onClick={() => {
                        remove(name);
                      }}
                    />
                  )}
                </Space>
              ))}
              <Flex justify="space-between" align="center">
                <Button
                  icon={<PlusOutlined />}
                  onClick={() => {
                    add({ cantidad: 1 });
                  }}
                >
                  Agregar ítem
                </Button>
                <Typography.Text strong>Total: {pesos(total)}</Typography.Text>
              </Flex>
            </Flex>
          )}
        </Form.List>
      </Form>
    </Modal>
  );
}

function ListaPresupuestos({ editable }: { editable: boolean }) {
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const presupuestos = usePresupuestos();
  const estado = useEstadoPresupuesto();
  const aceptar = useAceptarPresupuesto();
  const [nuevo, setNuevo] = useState(false);
  const columnas: TableColumnsType<Presupuesto> = [
    { title: 'N.º', dataIndex: 'numero', width: 70 },
    { title: 'Título', dataIndex: 'titulo' },
    { title: 'Cliente', dataIndex: ['cliente', 'nombre'], responsive: ['md'] },
    {
      title: 'Facturación',
      dataIndex: 'tipoFacturacion',
      responsive: ['lg'],
      render: (t: Presupuesto['tipoFacturacion']) => TIPO_FACTURACION_NOMBRE[t],
    },
    { title: 'Válido hasta', dataIndex: 'validoHasta', responsive: ['lg'], render: fecha },
    { title: 'Total', dataIndex: 'total', align: 'right', render: pesos },
    {
      title: 'Estado',
      dataIndex: 'estado',
      render: (e: EstadoPresupuesto) => (
        <Tag color={ESTADO_PRESUPUESTO[e].color}>{ESTADO_PRESUPUESTO[e].texto}</Tag>
      ),
    },
    {
      key: 'acciones',
      render: (_: unknown, p: Presupuesto) =>
        p.proyectoId ? (
          <Button type="link" onClick={() => void navigate(`/app/proyectos/${p.proyectoId ?? ''}`)}>
            Ver proyecto
          </Button>
        ) : (
          editable &&
          p.estado !== 'rechazado' && (
            <Space size={0}>
              {p.estado === 'borrador' && (
                <Button
                  type="link"
                  onClick={() => {
                    estado.mutate({ id: p.id, estado: 'enviado' });
                  }}
                >
                  Marcar enviado
                </Button>
              )}
              <Button
                type="link"
                onClick={() =>
                  void modal.confirm({
                    title: `¿Aceptar el presupuesto ${String(p.numero)}?`,
                    content:
                      'Se crea el proyecto con su cliente, monto, horas y las tareas del servicio.',
                    okText: 'Aceptar y crear proyecto',
                    cancelText: 'Cancelar',
                    onOk: () =>
                      aceptar.mutateAsync(p.id).then(({ proyectoId }) => {
                        void message.success('Proyecto creado');
                        void navigate(`/app/proyectos/${proyectoId}`);
                      }),
                  })
                }
              >
                Aceptar
              </Button>
              <Button
                type="link"
                danger
                onClick={() => {
                  estado.mutate({ id: p.id, estado: 'rechazado' });
                }}
              >
                Rechazar
              </Button>
            </Space>
          )
        ),
    },
  ];
  return (
    <Flex vertical gap="middle">
      {editable && (
        <Flex justify="flex-end">
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setNuevo(true);
            }}
          >
            Nuevo presupuesto
          </Button>
        </Flex>
      )}
      <Card styles={{ body: { padding: 0 } }}>
        <Handoff loading={presupuestos.isPending} skeleton={<Table loading columns={columnas} />}>
          <Table<Presupuesto>
            rowKey="id"
            columns={columnas}
            dataSource={presupuestos.data ?? []}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
          />
        </Handoff>
      </Card>
      <NuevoPresupuesto
        open={nuevo}
        onClose={() => {
          setNuevo(false);
        }}
      />
    </Flex>
  );
}

/** Clientes y presupuestos: un presupuesto aceptado se vuelve proyecto (P1). */
export function Clientes() {
  const sesion = useOutletContext<Sesion>();
  const editable = sesion.permisos.clientes === 'editar';
  return (
    <Flex vertical gap="large">
      <Encabezado titulo="Clientes" bajada="Tus clientes y los presupuestos que les mandaste." />
      <Tabs
        items={[
          { key: 'clientes', label: 'Clientes', children: <ListaClientes editable={editable} /> },
          {
            key: 'presupuestos',
            label: 'Presupuestos',
            children: <ListaPresupuestos editable={editable} />,
          },
        ]}
      />
    </Flex>
  );
}
