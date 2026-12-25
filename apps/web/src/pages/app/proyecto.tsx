import { TIPO_FACTURACION_NOMBRE, ESTADOS_PROYECTO } from '@quixote/shared';
import { ArrowLeftOutlined, PlusOutlined } from '@ant-design/icons';
import {
  Button,
  Card,
  Checkbox,
  Descriptions,
  Flex,
  Form,
  Input,
  InputNumber,
  Result,
  Segmented,
  Skeleton,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError } from '../../api/http.ts';
import {
  useAgregarHito,
  useAgregarTarea,
  useEstadoProyecto,
  useMarcarHito,
  useMarcarTarea,
  useProyecto,
} from '../../api/negocio.ts';
import { Encabezado } from '../../components/encabezado.tsx';
import { fecha, pesos } from '../../formato.ts';
import { Consumo, ESTADO_PROYECTO, ProyectoModal } from './proyectos.tsx';

/** Detalle de un proyecto: presupuesto y consumo, tareas, hitos y equipo. */
export function Proyecto() {
  const { id = '' } = useParams();
  const proyecto = useProyecto(id);
  const estado = useEstadoProyecto();
  const marcar = useMarcarTarea(id);
  const agregarTarea = useAgregarTarea(id);
  const agregarHito = useAgregarHito(id);
  const marcarHito = useMarcarHito(id);
  const [editando, setEditando] = useState(false);
  const [formTarea] = Form.useForm<{ nombre: string }>();
  const [formHito] = Form.useForm<{ nombre: string; monto: number }>();

  if (proyecto.isPending) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (!proyecto.data) {
    const noExiste = proyecto.error instanceof ApiError && proyecto.error.status === 404;
    return (
      <Result
        status={noExiste ? '404' : 'error'}
        title={noExiste ? 'No encontramos el proyecto' : 'No se pudo cargar el proyecto'}
        extra={<Link to="/app/proyectos">Volver a proyectos</Link>}
      />
    );
  }
  const p = proyecto.data;
  return (
    <Flex vertical gap="large">
      <Link to="/app/proyectos">
        <ArrowLeftOutlined /> Proyectos
      </Link>
      <Encabezado
        titulo={p.nombre}
        bajada={p.cliente.nombre}
        extra={
          p.puedeEditar && (
            <>
              <Segmented
                aria-label="Estado del proyecto"
                value={p.estado}
                options={ESTADOS_PROYECTO.map((e) => ({
                  value: e,
                  label: ESTADO_PROYECTO[e].texto,
                }))}
                onChange={(e) => {
                  estado.mutate({ id, estado: e });
                }}
              />
              <Button
                onClick={() => {
                  setEditando(true);
                }}
              >
                Editar
              </Button>
            </>
          )
        }
      />
      <Card>
        <Descriptions
          column={{ xs: 1, sm: 2, lg: 3 }}
          items={[
            {
              key: 'f',
              label: 'Facturación',
              children: TIPO_FACTURACION_NOMBRE[p.tipoFacturacion],
            },
            {
              key: 'e',
              label: 'Estado',
              children: (
                <Tag color={ESTADO_PROYECTO[p.estado].color}>{ESTADO_PROYECTO[p.estado].texto}</Tag>
              ),
            },
            {
              key: 'o',
              label: 'Origen',
              children: { manual: 'Manual', presupuesto: 'Presupuesto aceptado', trebol: 'Trebol' }[
                p.origen
              ],
            },
            { key: 'm', label: 'Presupuesto', children: pesos(p.presupuestoMonto) },
            { key: 't', label: 'Tarifa por hora', children: pesos(p.tarifaHora) },
            { key: 'l', label: 'Líder', children: p.lider?.nombre ?? '—' },
            { key: 'i', label: 'Inicio', children: fecha(p.fechaInicio) },
            { key: 'fin', label: 'Fin', children: fecha(p.fechaFin) },
            { key: 'c', label: 'Consumo de horas', children: <Consumo p={p} /> },
          ]}
        />
      </Card>
      <Flex gap="large" wrap align="flex-start">
        <Card title="Tareas" style={{ flex: '1 1 320px' }}>
          <Flex vertical gap="small">
            {p.tareas.length === 0 && (
              <Typography.Text type="secondary">Sin tareas todavía</Typography.Text>
            )}
            {p.tareas.map((t) => (
              <Checkbox
                key={t.id}
                checked={t.hecha}
                disabled={!p.puedeEditar}
                onChange={(e) => {
                  marcar.mutate({ tareaId: t.id, hecha: e.target.checked });
                }}
              >
                <Typography.Text delete={t.hecha}>{t.nombre}</Typography.Text>
              </Checkbox>
            ))}
          </Flex>
          {p.puedeEditar && (
            <Form
              name="nueva-tarea"
              form={formTarea}
              layout="inline"
              style={{ marginTop: 12 }}
              onFinish={(v) => {
                agregarTarea.mutate(v, {
                  onSuccess: () => {
                    formTarea.resetFields();
                  },
                });
              }}
            >
              <Form.Item
                name="nombre"
                rules={[{ required: true, message: 'Escribí la tarea' }]}
                style={{ flex: 1 }}
              >
                <Input placeholder="Nueva tarea" aria-label="Nueva tarea" />
              </Form.Item>
              <Button htmlType="submit" icon={<PlusOutlined />} loading={agregarTarea.isPending}>
                Agregar
              </Button>
            </Form>
          )}
        </Card>
        <Flex vertical gap="large" style={{ flex: '1 1 320px' }}>
          <Card title="Hitos" styles={{ body: { padding: p.hitos.length ? 0 : undefined } }}>
            {p.hitos.length > 0 && (
              <Table
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={p.hitos}
                columns={[
                  { title: 'Hito', dataIndex: 'nombre' },
                  { title: 'Fecha', dataIndex: 'fecha', render: fecha },
                  { title: 'Monto', dataIndex: 'monto', align: 'right', render: pesos },
                  {
                    title: 'Estado',
                    key: 'estado',
                    render: (_: unknown, h: (typeof p.hitos)[number]) =>
                      h.estado === 'facturado' ? (
                        <Tag color="success">Facturado</Tag>
                      ) : p.puedeEditar ? (
                        <Checkbox
                          checked={h.estado === 'cumplido'}
                          disabled={marcarHito.isPending}
                          onChange={(e) => {
                            marcarHito.mutate({
                              hitoId: h.id,
                              estado: e.target.checked ? 'cumplido' : 'pendiente',
                            });
                          }}
                        >
                          Cumplido
                        </Checkbox>
                      ) : (
                        <Tag>{h.estado === 'cumplido' ? 'Cumplido' : 'Pendiente'}</Tag>
                      ),
                  },
                ]}
              />
            )}
            {p.puedeEditar && (
              <Form
                name="nuevo-hito"
                form={formHito}
                layout="inline"
                style={{ padding: p.hitos.length ? 16 : 0 }}
                onFinish={(v) => {
                  agregarHito.mutate(v, {
                    onSuccess: () => {
                      formHito.resetFields();
                    },
                  });
                }}
              >
                <Form.Item name="nombre" rules={[{ required: true, message: 'Nombre' }]}>
                  <Input placeholder="Nuevo hito" aria-label="Nuevo hito" />
                </Form.Item>
                <Form.Item name="monto" rules={[{ required: true, message: 'Monto' }]}>
                  <InputNumber min={0} prefix="$" placeholder="Monto" aria-label="Monto del hito" />
                </Form.Item>
                <Button htmlType="submit" icon={<PlusOutlined />} loading={agregarHito.isPending}>
                  Agregar
                </Button>
              </Form>
            )}
            {!p.hitos.length && !p.puedeEditar && (
              <Typography.Text type="secondary">Sin hitos</Typography.Text>
            )}
          </Card>
          <Card title="Equipo">
            <Flex vertical gap="small">
              {p.miembros.length === 0 && (
                <Typography.Text type="secondary">Sin equipo asignado</Typography.Text>
              )}
              {p.miembros.map((m) => (
                <Flex key={m.usuarioId} justify="space-between">
                  <span>{m.nombre}</span>
                  {m.tarifaHora && (
                    <Typography.Text type="secondary">{pesos(m.tarifaHora)} / h</Typography.Text>
                  )}
                </Flex>
              ))}
            </Flex>
          </Card>
        </Flex>
      </Flex>
      {p.puedeEditar && (
        <ProyectoModal
          open={editando}
          onClose={() => {
            setEditando(false);
          }}
          inicial={{
            id: p.id,
            clienteId: p.cliente.id,
            nombre: p.nombre,
            tipoFacturacion: p.tipoFacturacion,
            presupuestoHoras: p.presupuestoHoras ?? undefined,
            presupuestoMonto: p.presupuestoMonto ?? undefined,
            tarifaHora: p.tarifaHora ?? undefined,
            liderId: p.lider?.id,
            fechaInicio: p.fechaInicio ?? undefined,
            fechaFin: p.fechaFin ?? undefined,
            miembros: p.miembros.map((m) => ({
              usuarioId: m.usuarioId,
              tarifaHora: m.tarifaHora ?? undefined,
            })),
          }}
        />
      )}
    </Flex>
  );
}
