import {
  CONDICIONES_IVA_EMPRESA,
  letrasPara,
  type EmpresaInput,
  type Servicio,
  numeroComprobante,
  type ServicioInput,
  type Sesion,
  type Talonario,
  type TalonarioInput,
} from '@quixote/shared';
import {
  Alert,
  App,
  Button,
  Card,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Segmented,
  Select,
  Steps,
  Switch,
  Table,
  Tag,
  Typography,
  type TableColumnsType,
} from 'antd';
import { useState } from 'react';
import { useOutletContext } from 'react-router';
import { useGuardarTalonario, useTalonarios } from '../../api/facturacion.ts';
import { ApiError } from '../../api/http.ts';
import {
  useGuardarEmpresa,
  useGuardarServicio,
  usePuestaEnMarcha,
  useServicios,
} from '../../api/negocio.ts';
import { Encabezado } from '../../components/encabezado.tsx';
import { Handoff } from '../../craft/index.tsx';
import { pesos } from '../../formato.ts';

const IVA_NOMBRE = { monotributo: 'Monotributo', responsable_inscripto: 'Responsable inscripto' };

/** Ayuda de un campo con el error que devolvió la API (si lo hay). */
const errorDe = (e: unknown) => (e instanceof ApiError ? e.message : undefined);

function DatosEmpresa({ editable }: { editable: boolean }) {
  const { message } = App.useApp();
  const puesta = usePuestaEnMarcha();
  const guardar = useGuardarEmpresa();
  const [form] = Form.useForm<EmpresaInput>();
  const condicion = Form.useWatch('condicionIva', form) as EmpresaInput['condicionIva'] | undefined;
  const empresa = puesta.data?.empresa;
  if (puesta.isPending) return <Card loading title="Datos de la empresa" />;
  // Sin los datos no se muestra el formulario: guardarlo vacío pisaría el CUIT y el domicilio.
  if (!puesta.data) {
    return (
      <Card title="Datos de la empresa">
        <Alert type="error" showIcon title="No se pudieron cargar los datos de la empresa" />
      </Card>
    );
  }
  return (
    <Card title="Datos de la empresa">
      <Form<EmpresaInput>
        name="empresa"
        form={form}
        layout="vertical"
        disabled={!editable}
        initialValues={{
          razonSocial: empresa?.razonSocial ?? '',
          cuit: empresa?.cuit ?? '',
          domicilio: empresa?.domicilio ?? '',
          condicionIva: empresa?.condicionIva ?? 'monotributo',
        }}
        onFinish={(v) => {
          guardar.mutate(v, { onSuccess: () => void message.success('Datos guardados') });
        }}
      >
        <Form.Item name="razonSocial" label="Razón social" rules={[{ required: true, min: 2 }]}>
          <Input />
        </Form.Item>
        <Form.Item
          name="cuit"
          label="CUIT"
          validateStatus={guardar.error ? 'error' : ''}
          help={errorDe(guardar.error)}
        >
          <Input placeholder="30-12345678-9" inputMode="numeric" />
        </Form.Item>
        <Form.Item name="domicilio" label="Domicilio">
          <Input />
        </Form.Item>
        <Form.Item
          name="condicionIva"
          label="Condición frente al IVA"
          extra={
            condicion && (
              <span>
                Facturás con letra{' '}
                {letrasPara(condicion).map((l) => (
                  <Tag key={l} color="processing">
                    {l}
                  </Tag>
                ))}
              </span>
            )
          }
        >
          <Segmented
            options={CONDICIONES_IVA_EMPRESA.map((c) => ({ value: c, label: IVA_NOMBRE[c] }))}
          />
        </Form.Item>
        {editable && (
          <Button type="primary" htmlType="submit" loading={guardar.isPending}>
            Guardar
          </Button>
        )}
      </Form>
    </Card>
  );
}

function Servicios({ editable }: { editable: boolean }) {
  const { message } = App.useApp();
  const servicios = useServicios();
  const guardar = useGuardarServicio();
  const [editando, setEditando] = useState<Partial<Servicio> | null>(null);
  const [form] = Form.useForm<ServicioInput>();

  const columnas: TableColumnsType<Servicio> = [
    { title: 'Servicio', dataIndex: 'nombre' },
    { title: 'Tarifa por hora', dataIndex: 'tarifaHora', align: 'right', render: pesos },
    {
      title: 'Tareas sugeridas',
      dataIndex: 'tareasSugeridas',
      responsive: ['md'],
      render: (t: string[]) => t.join(' · ') || '—',
    },
    ...(editable
      ? [
          {
            key: 'editar',
            width: 90,
            render: (_: unknown, s: Servicio) => (
              <Button
                type="link"
                onClick={() => {
                  setEditando(s);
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
    <Card
      title="Tarifas y servicios"
      extra={
        editable && (
          <Button
            onClick={() => {
              setEditando({ tareasSugeridas: [] });
            }}
          >
            Nuevo servicio
          </Button>
        )
      }
      styles={{ body: { padding: 0 } }}
    >
      <Handoff loading={servicios.isPending} skeleton={<Table loading columns={columnas} />}>
        <Table<Servicio>
          rowKey="id"
          columns={columnas}
          dataSource={servicios.data ?? []}
          pagination={false}
        />
      </Handoff>
      <Modal
        open={editando !== null}
        title={editando?.id ? 'Editar servicio' : 'Nuevo servicio'}
        okText="Guardar"
        cancelText="Cancelar"
        confirmLoading={guardar.isPending}
        destroyOnHidden
        onCancel={() => {
          setEditando(null);
        }}
        onOk={() => {
          form.submit();
        }}
      >
        <Form<ServicioInput>
          name="servicio"
          form={form}
          layout="vertical"
          preserve={false}
          initialValues={editando ?? {}}
          onFinish={(v) => {
            guardar.mutate(
              { ...v, id: editando?.id },
              {
                onSuccess: () => {
                  setEditando(null);
                  void message.success('Servicio guardado');
                },
              },
            );
          }}
        >
          <Form.Item name="nombre" label="Nombre" rules={[{ required: true, min: 2 }]}>
            <Input />
          </Form.Item>
          <Form.Item name="tarifaHora" label="Tarifa por hora" rules={[{ required: true }]}>
            <InputNumber min={0} prefix="$" style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="tareasSugeridas"
            label="Tareas sugeridas"
            extra="Se cargan solas al crear un proyecto de este servicio."
          >
            <Select mode="tags" open={false} placeholder="Escribí una tarea y Enter" />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

/** Talonarios: un punto de venta con su propia numeración por tipo y letra (P3, sin ARCA). */
function Talonarios({ editable }: { editable: boolean }) {
  const { message } = App.useApp();
  const talonarios = useTalonarios();
  const guardar = useGuardarTalonario();
  const [editando, setEditando] = useState<Partial<Talonario> | null>(null);
  const [form] = Form.useForm<TalonarioInput>();

  const columnas: TableColumnsType<Talonario> = [
    {
      title: 'Punto de venta',
      dataIndex: 'puntoVenta',
      render: (n: number) => numeroComprobante(n, 1).slice(0, 4),
    },
    { title: 'Descripción', dataIndex: 'descripcion' },
    { title: 'Emitidos', dataIndex: 'emitidos', align: 'right', responsive: ['md'] },
    {
      title: 'Estado',
      dataIndex: 'activo',
      render: (a: boolean) => (
        <Tag color={a ? 'success' : 'default'}>{a ? 'Activo' : 'Inactivo'}</Tag>
      ),
    },
    ...(editable
      ? [
          {
            key: 'editar',
            width: 90,
            render: (_: unknown, t: Talonario) => (
              <Button
                type="link"
                onClick={() => {
                  setEditando(t);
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
    <Card
      title="Talonarios"
      extra={
        editable && (
          <Button
            onClick={() => {
              const usados = (talonarios.data ?? []).map((t) => t.puntoVenta);
              setEditando({ puntoVenta: Math.max(0, ...usados) + 1, activo: true });
            }}
          >
            Nuevo talonario
          </Button>
        )
      }
      styles={{ body: { padding: 0 } }}
    >
      <Typography.Paragraph type="secondary" style={{ margin: '12px 16px 0' }}>
        Cada talonario numera sus facturas y notas por separado. Los comprobantes son de
        demostración: no se autorizan en ARCA.
      </Typography.Paragraph>
      <Handoff loading={talonarios.isPending} skeleton={<Table loading columns={columnas} />}>
        <Table<Talonario>
          rowKey="id"
          columns={columnas}
          dataSource={talonarios.data ?? []}
          pagination={false}
        />
      </Handoff>
      <Modal
        open={editando !== null}
        title={editando?.id ? 'Editar talonario' : 'Nuevo talonario'}
        okText="Guardar"
        cancelText="Cancelar"
        confirmLoading={guardar.isPending}
        destroyOnHidden
        onCancel={() => {
          setEditando(null);
        }}
        onOk={() => {
          form.submit();
        }}
      >
        <Form<TalonarioInput>
          name="talonario"
          form={form}
          layout="vertical"
          preserve={false}
          initialValues={editando ?? {}}
          onFinish={(v) => {
            guardar.mutate(
              { ...v, id: editando?.id },
              {
                onSuccess: () => {
                  setEditando(null);
                  void message.success('Talonario guardado');
                },
                onError: (e) => {
                  void message.error(e.message);
                },
              },
            );
          }}
        >
          <Form.Item
            name="puntoVenta"
            label="Punto de venta"
            rules={[{ required: true }]}
            extra={editando?.emitidos ? 'Ya tiene comprobantes: el número queda fijo.' : undefined}
          >
            <InputNumber
              min={1}
              max={99999}
              precision={0}
              disabled={Boolean(editando?.emitidos)}
              style={{ width: '100%' }}
            />
          </Form.Item>
          <Form.Item name="descripcion" label="Descripción" rules={[{ required: true, min: 2 }]}>
            <Input placeholder="Talonario principal" />
          </Form.Item>
          <Form.Item name="activo" label="Activo" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

/** P0 · Puesta en marcha: empresa, condición frente al IVA, talonarios y servicios. */
export function Configuracion() {
  const sesion = useOutletContext<Sesion>();
  const editable = sesion.permisos.configuracion === 'editar';
  const puesta = usePuestaEnMarcha();
  const pasos = puesta.data?.pasos ?? [];
  return (
    <Flex vertical gap="large">
      <Encabezado
        titulo="Configuración"
        bajada="Dejá la cuenta lista para facturar: empresa, IVA, tarifas, clientes y equipo."
      />
      <Card title="Puesta en marcha" loading={puesta.isPending}>
        <Flex vertical gap="middle">
          <Progress
            percent={Math.round((puesta.data?.avance ?? 0) * 100)}
            aria-label="Avance de la puesta en marcha"
          />
          <Steps
            size="small"
            orientation="vertical"
            items={pasos.map((p) => ({
              title: p.titulo,
              status: p.hecho ? 'finish' : p.proximo ? 'wait' : 'process',
              description: p.proximo ? (
                <Typography.Text type="secondary">Llega con finanzas</Typography.Text>
              ) : undefined,
            }))}
          />
        </Flex>
      </Card>
      <DatosEmpresa editable={editable} />
      {sesion.permisos.facturacion && <Talonarios editable={editable} />}
      <Servicios editable={editable} />
    </Flex>
  );
}
