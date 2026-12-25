import {
  CRONOMETRO_OLVIDADO_HORAS,
  formatoHoras,
  inicioSemana,
  sumarDias,
  type EstadoHora,
  type Hora,
  type HoraInput,
  type Sesion,
} from '@quixote/shared';
import {
  CaretRightOutlined,
  LeftOutlined,
  PlusOutlined,
  RightOutlined,
  SendOutlined,
} from '@ant-design/icons';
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
  Statistic,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  type TableColumnsType,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router';
import {
  useBorrarHora,
  useCronometro,
  useDescartarCronometro,
  useEnviarSemana,
  useGuardarHora,
  useHoras,
  useIniciarCronometro,
  useParaCargar,
  usePararCronometro,
  useRevisarHoras,
} from '../../api/negocio.ts';
import { Encabezado } from '../../components/encabezado.tsx';
import { Handoff } from '../../craft/index.tsx';
import { fecha, hoy } from '../../formato.ts';

const ESTADO_HORA: Record<EstadoHora, { color: string; texto: string }> = {
  borrador: { color: 'default', texto: 'Borrador' },
  enviada: { color: 'processing', texto: 'Enviada' },
  aprobada: { color: 'success', texto: 'Aprobada' },
  rechazada: { color: 'error', texto: 'Rechazada' },
};

/** 3725000 ms → «01:02:05». */
const reloj = (ms: number) =>
  [ms / 3600_000, (ms / 60_000) % 60, (ms / 1000) % 60]
    .map((n) => String(Math.floor(n)).padStart(2, '0'))
    .join(':');

const editable = (h: Hora) => h.estado === 'borrador' || h.estado === 'rechazada';

/** Proyecto y tarea: la tarea depende del proyecto elegido. */
function ProyectoTarea({ proyectoId }: { proyectoId?: string }) {
  const proyectos = useParaCargar();
  const form = Form.useFormInstance();
  const tareas = proyectos.data?.find((p) => p.id === proyectoId)?.tareas ?? [];
  return (
    <>
      <Form.Item
        name="proyectoId"
        label="Proyecto"
        rules={[{ required: true, message: 'Elegí un proyecto' }]}
      >
        <Select
          showSearch={{ optionFilterProp: 'label' }}
          loading={proyectos.isPending}
          // La tarea es del proyecto anterior.
          onChange={() => {
            form.setFieldValue('tareaId', undefined);
          }}
          options={(proyectos.data ?? []).map((p) => ({ value: p.id, label: p.nombre }))}
        />
      </Form.Item>
      <Form.Item name="tareaId" label="Tarea">
        <Select
          allowClear
          disabled={!tareas.length}
          options={tareas.map((t) => ({ value: t.id, label: t.nombre }))}
        />
      </Form.Item>
    </>
  );
}

function Cronometro() {
  const { message } = App.useApp();
  const crono = useCronometro();
  const iniciar = useIniciarCronometro();
  const parar = usePararCronometro();
  const descartar = useDescartarCronometro();
  const [form] = Form.useForm<{ proyectoId: string; tareaId?: string; descripcion?: string }>();
  const proyectoId = Form.useWatch('proyectoId', form);
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    if (!crono.data) return;
    const t = setInterval(() => {
      setAhora(Date.now());
    }, 1000);
    return () => {
      clearInterval(t);
    };
  }, [crono.data]);

  if (crono.isPending) return <Card loading title="Cronómetro" />;
  const c = crono.data;
  if (c) {
    const ms = Math.max(0, ahora - new Date(c.iniciadoEl).getTime());
    const olvidado = ms > CRONOMETRO_OLVIDADO_HORAS * 3600_000;
    return (
      <Card title="Cronómetro">
        <Flex vertical gap="middle">
          {olvidado && (
            <Alert
              type="warning"
              showIcon
              title={`Está prendido hace más de ${String(CRONOMETRO_OLVIDADO_HORAS)} horas. ¿Te olvidaste de pararlo?`}
            />
          )}
          <Flex justify="space-between" align="center" wrap gap="middle">
            <Statistic
              title={`${c.proyecto.nombre}${c.tarea ? ` · ${c.tarea.nombre}` : ''}`}
              value={reloj(ms)}
            />
            <Space>
              <Button
                onClick={() => {
                  descartar.mutate(undefined);
                }}
                loading={descartar.isPending}
              >
                Descartar
              </Button>
              <Button
                type="primary"
                loading={parar.isPending}
                onClick={() => {
                  parar.mutate(undefined, {
                    onSuccess: (r) => void message.success(`Cargadas ${formatoHoras(r.minutos)} h`),
                  });
                }}
              >
                Parar y cargar
              </Button>
            </Space>
          </Flex>
        </Flex>
      </Card>
    );
  }
  return (
    <Card title="Cronómetro">
      <Form
        name="cronometro"
        form={form}
        layout="vertical"
        onFinish={(v) => {
          iniciar.mutate(v);
        }}
      >
        <Flex gap="middle" wrap align="flex-end">
          <div style={{ flex: '1 1 220px' }}>
            <ProyectoTarea proyectoId={proyectoId} />
          </div>
          <Form.Item name="descripcion" label="En qué trabajás" style={{ flex: '1 1 220px' }}>
            <Input />
          </Form.Item>
          <Form.Item>
            <Button
              type="primary"
              htmlType="submit"
              icon={<CaretRightOutlined />}
              loading={iniciar.isPending}
            >
              Iniciar
            </Button>
          </Form.Item>
        </Flex>
      </Form>
    </Card>
  );
}

type FormHora = Omit<HoraInput, 'fecha' | 'minutos'> & { fecha: Dayjs; horas: number };

function CargaModal({ hora, onClose }: { hora: Partial<Hora> | null; onClose: () => void }) {
  const { message } = App.useApp();
  const guardar = useGuardarHora();
  const [form] = Form.useForm<FormHora>();
  const proyectoId = Form.useWatch('proyectoId', form);
  return (
    <Modal
      open={hora !== null}
      title={hora?.id ? 'Editar horas' : 'Cargar horas'}
      okText="Guardar"
      cancelText="Cancelar"
      confirmLoading={guardar.isPending}
      destroyOnHidden
      onCancel={onClose}
      onOk={() => {
        form.submit();
      }}
    >
      <Form<FormHora>
        name="carga-horas"
        form={form}
        layout="vertical"
        preserve={false}
        initialValues={{
          proyectoId: hora?.proyecto?.id,
          tareaId: hora?.tarea?.id,
          descripcion: hora?.descripcion,
          facturable: hora?.facturable ?? true,
          fecha: dayjs(hora?.fecha ?? hoy()),
          horas: hora?.minutos ? hora.minutos / 60 : undefined,
        }}
        onFinish={({ fecha: f, horas, ...v }) => {
          guardar.mutate(
            { ...v, id: hora?.id, fecha: f.format('YYYY-MM-DD'), minutos: Math.round(horas * 60) },
            {
              onSuccess: () => {
                onClose();
                void message.success('Horas guardadas');
              },
            },
          );
        }}
      >
        <ProyectoTarea proyectoId={proyectoId} />
        <Flex gap="middle">
          <Form.Item name="fecha" label="Día" rules={[{ required: true }]} style={{ flex: 1 }}>
            <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="horas"
            label="Horas"
            rules={[{ required: true, message: 'Cuántas horas' }]}
            style={{ flex: 1 }}
          >
            <InputNumber min={0.25} max={24} step={0.25} style={{ width: '100%' }} />
          </Form.Item>
        </Flex>
        <Form.Item
          name="descripcion"
          label="Qué hiciste"
          rules={[{ required: true, message: 'Contá qué hiciste' }]}
        >
          <Input.TextArea rows={2} maxLength={500} />
        </Form.Item>
        <Form.Item name="facturable" label="Facturable">
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
}

const columnasBase: TableColumnsType<Hora> = [
  { title: 'Día', dataIndex: 'fecha', width: 110, render: fecha },
  {
    title: 'Proyecto',
    key: 'proyecto',
    render: (_: unknown, h) => (
      <span>
        {h.proyecto.nombre}
        {h.tarea && <Typography.Text type="secondary"> · {h.tarea.nombre}</Typography.Text>}
      </span>
    ),
  },
  { title: 'Descripción', dataIndex: 'descripcion', responsive: ['md'] },
  {
    title: 'Horas',
    dataIndex: 'minutos',
    align: 'right',
    width: 80,
    render: (m: number, h) => (
      <span title={h.facturable ? 'Facturable' : 'No facturable'}>
        {formatoHoras(m)}
        {!h.facturable && '*'}
      </span>
    ),
  },
  {
    title: 'Estado',
    dataIndex: 'estado',
    width: 110,
    render: (e: EstadoHora, h) => (
      <Tag color={ESTADO_HORA[e].color} title={h.motivoRechazo ?? undefined}>
        {ESTADO_HORA[e].texto}
      </Tag>
    ),
  },
];

function MisHoras({ desde }: { desde: string }) {
  const { message, modal } = App.useApp();
  const horas = useHoras(desde, 'mias');
  const enviar = useEnviarSemana();
  const borrar = useBorrarHora();
  const [editando, setEditando] = useState<Partial<Hora> | null>(null);
  const lista = horas.data ?? [];
  const total = lista.reduce((s, h) => s + h.minutos, 0);
  const pendientes = lista.filter(editable).length;
  const rechazadas = lista.filter((h) => h.estado === 'rechazada');
  const columnas: TableColumnsType<Hora> = [
    ...columnasBase,
    {
      key: 'acciones',
      width: 150,
      render: (_: unknown, h) =>
        editable(h) && (
          <Space size={0}>
            <Button
              type="link"
              onClick={() => {
                setEditando(h);
              }}
            >
              Editar
            </Button>
            <Button
              type="link"
              danger
              onClick={() =>
                void modal.confirm({
                  title: '¿Borrar estas horas?',
                  okText: 'Borrar',
                  okButtonProps: { danger: true },
                  cancelText: 'Cancelar',
                  onOk: () => borrar.mutateAsync(h.id),
                })
              }
            >
              Borrar
            </Button>
          </Space>
        ),
    },
  ];
  return (
    <Flex vertical gap="middle">
      {rechazadas.map((h) => (
        <Alert
          key={h.id}
          type="error"
          showIcon
          title={`Rechazadas: ${h.proyecto.nombre} el ${fecha(h.fecha)}`}
          description={h.motivoRechazo}
        />
      ))}
      <Flex justify="space-between" align="center" wrap gap="middle">
        <Typography.Text>
          Total de la semana: <strong>{formatoHoras(total)} h</strong>
        </Typography.Text>
        <Space wrap>
          <Button
            icon={<PlusOutlined />}
            onClick={() => {
              setEditando({});
            }}
          >
            Cargar horas
          </Button>
          <Button
            type="primary"
            icon={<SendOutlined />}
            disabled={!pendientes}
            loading={enviar.isPending}
            onClick={() => {
              enviar.mutate(desde, {
                onSuccess: (r) => void message.success(`${String(r.enviadas)} registros enviados`),
              });
            }}
          >
            Enviar semana{pendientes ? ` (${String(pendientes)})` : ''}
          </Button>
        </Space>
      </Flex>
      <Card styles={{ body: { padding: 0 } }}>
        <Handoff loading={horas.isPending} skeleton={<Table loading columns={columnas} />}>
          <Table<Hora>
            rowKey="id"
            columns={columnas}
            dataSource={lista}
            pagination={false}
            locale={{ emptyText: 'No cargaste horas esta semana' }}
          />
        </Handoff>
      </Card>
      <CargaModal
        hora={editando}
        onClose={() => {
          setEditando(null);
        }}
      />
    </Flex>
  );
}

function HorasEquipo({ desde, aprueba }: { desde: string; aprueba: boolean }) {
  const { message } = App.useApp();
  const horas = useHoras(desde, 'equipo');
  const revisar = useRevisarHoras();
  const [elegidas, setElegidas] = useState<string[]>([]);
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const columnas: TableColumnsType<Hora> = [
    { title: 'Persona', dataIndex: ['usuario', 'nombre'] },
    ...columnasBase,
  ];
  const listo = (r: { revisadas: number }, texto: string) => {
    setElegidas([]);
    setRechazando(false);
    setMotivo('');
    void message.success(`${String(r.revisadas)} registros ${texto}`);
  };
  return (
    <Flex vertical gap="middle">
      <Flex justify="flex-end" gap="small" hidden={!aprueba}>
        <Button
          disabled={!elegidas.length}
          onClick={() => {
            setRechazando(true);
          }}
        >
          Rechazar
        </Button>
        <Button
          type="primary"
          disabled={!elegidas.length}
          loading={revisar.isPending && !rechazando}
          onClick={() => {
            revisar.mutate(
              { ids: elegidas, aprobar: true },
              {
                onSuccess: (r) => {
                  listo(r, 'aprobados');
                },
              },
            );
          }}
        >
          Aprobar{elegidas.length ? ` (${String(elegidas.length)})` : ''}
        </Button>
      </Flex>
      <Card styles={{ body: { padding: 0 } }}>
        <Handoff loading={horas.isPending} skeleton={<Table loading columns={columnas} />}>
          <Table<Hora>
            rowKey="id"
            columns={columnas}
            dataSource={horas.data ?? []}
            pagination={false}
            {...(aprueba && {
              rowSelection: {
                selectedRowKeys: elegidas,
                onChange: (keys) => {
                  setElegidas(keys.map(String));
                },
                getCheckboxProps: (h) => ({ disabled: h.estado !== 'enviada' }),
              },
            })}
            locale={{ emptyText: 'Nadie cargó horas esta semana' }}
          />
        </Handoff>
      </Card>
      <Modal
        open={rechazando}
        title="Rechazar horas"
        okText="Rechazar"
        okButtonProps={{ danger: true, disabled: !motivo.trim() }}
        cancelText="Cancelar"
        confirmLoading={revisar.isPending}
        onCancel={() => {
          setRechazando(false);
        }}
        onOk={() => {
          revisar.mutate(
            { ids: elegidas, aprobar: false, motivo },
            {
              onSuccess: (r) => {
                listo(r, 'rechazados');
              },
            },
          );
        }}
      >
        <Typography.Paragraph>
          La persona ve el motivo y puede corregirlas y volver a enviarlas.
        </Typography.Paragraph>
        <Input.TextArea
          aria-label="Motivo del rechazo"
          rows={3}
          maxLength={300}
          value={motivo}
          onChange={(e) => {
            setMotivo(e.target.value);
          }}
        />
      </Modal>
    </Flex>
  );
}

/** P2 · Horas: cronómetro o carga a mano, envío semanal y aprobación del líder. */
export function Horas() {
  const sesion = useOutletContext<Sesion>();
  const [desde, setDesde] = useState(() => inicioSemana(hoy()));
  const puedeCargar = sesion.permisos.horas === 'editar';
  const veEquipo = sesion.viendoComo.rol !== 'miembro';
  const apruebaEquipo = puedeCargar && veEquipo;
  const semana = (
    <Space>
      <Button
        aria-label="Semana anterior"
        icon={<LeftOutlined />}
        onClick={() => {
          setDesde(sumarDias(desde, -7));
        }}
      />
      <Typography.Text strong>
        {fecha(desde)} – {fecha(sumarDias(desde, 6))}
      </Typography.Text>
      <Button
        aria-label="Semana siguiente"
        icon={<RightOutlined />}
        onClick={() => {
          setDesde(sumarDias(desde, 7));
        }}
      />
    </Space>
  );
  const pestanias = [
    ...(puedeCargar
      ? [{ key: 'mias', label: 'Mis horas', children: <MisHoras desde={desde} /> }]
      : []),
    ...(veEquipo
      ? [
          {
            key: 'equipo',
            label: apruebaEquipo ? 'Para aprobar' : 'Equipo',
            children: <HorasEquipo key={desde} desde={desde} aprueba={apruebaEquipo} />,
          },
        ]
      : []),
  ];
  return (
    <Flex vertical gap="large">
      <Encabezado
        titulo="Horas"
        bajada="Una hora que no se anota no se cobra. Cargalas en el día y enviá la semana."
        extra={semana}
      />
      {puedeCargar && <Cronometro />}
      <Tabs items={pestanias} />
    </Flex>
  );
}
