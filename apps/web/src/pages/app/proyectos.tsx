import {
  ALERTA_CONSUMO,
  ROL_NOMBRE,
  TIPO_FACTURACION_NOMBRE,
  TIPOS_FACTURACION,
  type EstadoProyecto,
  type ProyectoInput,
  type ProyectoResumen,
  type Sesion,
} from '@quixote/shared';
import { PlusOutlined } from '@ant-design/icons';
import {
  App,
  Button,
  Card,
  DatePicker,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Select,
  Table,
  Tag,
  Tooltip,
  type TableColumnsType,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router';
import { useEquipo } from '../../api/acceso.ts';
import { useClientes, useGuardarProyecto, useProyectos, useServicios } from '../../api/negocio.ts';
import { Encabezado } from '../../components/encabezado.tsx';
import { Handoff } from '../../craft/index.tsx';
import { pesos } from '../../formato.ts';

export const ESTADO_PROYECTO: Record<EstadoProyecto, { color: string; texto: string }> = {
  activo: { color: 'success', texto: 'Activo' },
  pausado: { color: 'warning', texto: 'Pausado' },
  terminado: { color: 'default', texto: 'Terminado' },
};

/** Barra de consumo del presupuesto en horas: se marca en rojo desde el 80 %. */
export function Consumo({
  p,
}: {
  p: Pick<ProyectoResumen, 'consumo' | 'horasUsadas' | 'presupuestoHoras'>;
}) {
  if (p.consumo === null) return <span>{p.horasUsadas} h</span>;
  const alerta = p.consumo >= ALERTA_CONSUMO;
  return (
    <Tooltip title={`${String(p.horasUsadas)} de ${String(p.presupuestoHoras)} h`}>
      <Progress
        percent={Math.round(p.consumo * 100)}
        size="small"
        status={alerta ? 'exception' : 'normal'}
        aria-label={`Consumo del presupuesto: ${String(Math.round(p.consumo * 100))} %`}
      />
    </Tooltip>
  );
}

type FormProyecto = Omit<ProyectoInput, 'fechaInicio' | 'fechaFin' | 'miembros'> & {
  fechas?: [Dayjs | null, Dayjs | null];
  miembros?: string[];
};

/** Alta (o edición) de un proyecto: cliente, forma de facturar, presupuesto, equipo y fechas. */
export function ProyectoModal({
  open,
  inicial,
  onClose,
}: {
  open: boolean;
  inicial?: ProyectoInput & { id: string };
  onClose: (id?: string) => void;
}) {
  const sesion = useOutletContext<Sesion>();
  const { message } = App.useApp();
  const clientes = useClientes(open && Boolean(sesion.permisos.clientes));
  const servicios = useServicios(open && Boolean(sesion.permisos.clientes));
  const equipo = useEquipo(open && Boolean(sesion.permisos.equipo));
  const guardar = useGuardarProyecto();
  const [form] = Form.useForm<FormProyecto>();
  const personas = equipo.data?.filter((u) => u.rol !== 'contador' && u.rol !== 'lectura') ?? [];
  return (
    <Modal
      open={open}
      title={inicial ? 'Editar proyecto' : 'Nuevo proyecto'}
      okText="Guardar"
      cancelText="Cancelar"
      width={640}
      confirmLoading={guardar.isPending}
      destroyOnHidden
      onCancel={() => {
        onClose();
      }}
      onOk={() => {
        form.submit();
      }}
    >
      <Form<FormProyecto>
        name="proyecto"
        form={form}
        layout="vertical"
        preserve={false}
        initialValues={{
          tipoFacturacion: 'horas',
          ...inicial,
          miembros: inicial?.miembros?.map((m) => m.usuarioId),
          fechas: [
            inicial?.fechaInicio ? dayjs(inicial.fechaInicio) : null,
            inicial?.fechaFin ? dayjs(inicial.fechaFin) : null,
          ],
        }}
        onFinish={({ fechas, miembros = inicial?.miembros?.map((m) => m.usuarioId), ...v }) => {
          guardar.mutate(
            {
              ...v,
              // Un campo de número vaciado queda en null: es lo mismo que sin dato.
              presupuestoHoras: v.presupuestoHoras ?? undefined,
              presupuestoMonto: v.presupuestoMonto ?? undefined,
              tarifaHora: v.tarifaHora ?? undefined,
              // Sin permiso de equipo el campo no se muestra: se conserva lo que había. Con permiso,
              // vaciarlo quita al líder.
              liderId: sesion.permisos.equipo ? (v.liderId ?? undefined) : inicial?.liderId,
              id: inicial?.id,
              fechaInicio: fechas?.[0]?.format('YYYY-MM-DD'),
              fechaFin: fechas?.[1]?.format('YYYY-MM-DD'),
              miembros: (miembros ?? []).map((usuarioId) => ({
                usuarioId,
                tarifaHora: inicial?.miembros?.find((m) => m.usuarioId === usuarioId)?.tarifaHora,
              })),
            },
            {
              onSuccess: ({ id }) => {
                onClose(id);
                void message.success('Proyecto guardado');
              },
            },
          );
        }}
      >
        <Form.Item name="nombre" label="Nombre" rules={[{ required: true, min: 2 }]}>
          <Input />
        </Form.Item>
        <Form.Item name="clienteId" label="Cliente" rules={[{ required: true }]}>
          <Select
            showSearch={{ optionFilterProp: 'label' }}
            loading={clientes.isPending}
            options={(clientes.data ?? []).map((c) => ({ value: c.id, label: c.nombre }))}
          />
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
          {!inicial && (
            <Form.Item
              name="servicioId"
              label="Servicio"
              tooltip="Carga sus tareas sugeridas y su tarifa"
              style={{ flex: 1, minWidth: 180 }}
            >
              <Select
                allowClear
                options={(servicios.data ?? []).map((s) => ({ value: s.id, label: s.nombre }))}
              />
            </Form.Item>
          )}
        </Flex>
        <Flex gap="middle" wrap>
          <Form.Item
            name="presupuestoHoras"
            label="Presupuesto en horas"
            style={{ flex: 1, minWidth: 150 }}
          >
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="presupuestoMonto"
            label="Presupuesto en $"
            style={{ flex: 1, minWidth: 150 }}
          >
            <InputNumber min={0} prefix="$" style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="tarifaHora" label="Tarifa por hora" style={{ flex: 1, minWidth: 150 }}>
            <InputNumber min={0} prefix="$" style={{ width: '100%' }} />
          </Form.Item>
        </Flex>
        {sesion.permisos.equipo && (
          <Flex gap="middle" wrap>
            <Form.Item name="liderId" label="Líder" style={{ flex: 1, minWidth: 200 }}>
              <Select
                allowClear
                options={personas.map((u) => ({
                  value: u.id,
                  label: `${u.nombre} (${ROL_NOMBRE[u.rol]})`,
                }))}
              />
            </Form.Item>
            <Form.Item name="miembros" label="Equipo" style={{ flex: 1, minWidth: 200 }}>
              <Select
                mode="multiple"
                options={personas.map((u) => ({ value: u.id, label: u.nombre }))}
              />
            </Form.Item>
          </Flex>
        )}
        <Form.Item name="fechas" label="Fechas">
          <DatePicker.RangePicker
            format="DD/MM/YYYY"
            allowEmpty={[true, true]}
            style={{ width: '100%' }}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

/** P1 · Proyectos: el líder y el miembro ven solo los suyos. */
export function Proyectos() {
  const sesion = useOutletContext<Sesion>();
  const navigate = useNavigate();
  const proyectos = useProyectos();
  const [nuevo, setNuevo] = useState(false);
  const puedeCrear = sesion.permisos.proyectos === 'editar' && Boolean(sesion.permisos.clientes);
  const columnas: TableColumnsType<ProyectoResumen> = [
    {
      title: 'Proyecto',
      dataIndex: 'nombre',
      render: (n: string, p) => <Link to={`/app/proyectos/${p.id}`}>{n}</Link>,
    },
    { title: 'Cliente', dataIndex: ['cliente', 'nombre'], responsive: ['md'] },
    {
      title: 'Facturación',
      dataIndex: 'tipoFacturacion',
      responsive: ['lg'],
      render: (t: ProyectoResumen['tipoFacturacion']) => TIPO_FACTURACION_NOMBRE[t],
    },
    {
      title: 'Líder',
      dataIndex: ['lider', 'nombre'],
      responsive: ['lg'],
      render: (n?: string) => n ?? '—',
    },
    {
      title: 'Presupuesto',
      dataIndex: 'presupuestoMonto',
      align: 'right',
      responsive: ['md'],
      render: pesos,
    },
    { title: 'Consumo', key: 'consumo', width: 180, render: (_: unknown, p) => <Consumo p={p} /> },
    {
      title: 'Estado',
      dataIndex: 'estado',
      render: (e: EstadoProyecto) => (
        <Tag color={ESTADO_PROYECTO[e].color}>{ESTADO_PROYECTO[e].texto}</Tag>
      ),
    },
  ];
  return (
    <Flex vertical gap="large">
      <Encabezado
        titulo="Proyectos"
        bajada="El trabajo que le vendés a cada cliente; las horas, gastos y facturas cuelgan de acá."
        extra={
          puedeCrear && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setNuevo(true);
              }}
            >
              Nuevo proyecto
            </Button>
          )
        }
      />
      <Card styles={{ body: { padding: 0 } }}>
        <Handoff loading={proyectos.isPending} skeleton={<Table loading columns={columnas} />}>
          <Table<ProyectoResumen>
            rowKey="id"
            columns={columnas}
            dataSource={proyectos.data ?? []}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
          />
        </Handoff>
      </Card>
      <ProyectoModal
        open={nuevo}
        onClose={(id) => {
          setNuevo(false);
          if (id) void navigate(`/app/proyectos/${id}`);
        }}
      />
    </Flex>
  );
}
