import {
  ALICUOTAS_IVA,
  MONEDAS,
  TIPO_COMPROBANTE_NOMBRE,
  formatoHoras,
  minutosAHoras,
  numeroComprobante,
  type ComprobanteInput,
  type ComprobanteResumen,
  type Facturable,
  type ItemComprobanteInput,
  type Sesion,
  type TipoComprobante,
} from '@quixote/shared';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import {
  Alert,
  App,
  Button,
  Card,
  Empty,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  type TableColumnsType,
} from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router';
import {
  useComprobantes,
  useCrearNota,
  useFacturable,
  useFacturarProyecto,
  useGuardarComprobante,
  useTalonarios,
} from '../../api/facturacion.ts';
import { useClientes } from '../../api/negocio.ts';
import { Encabezado } from '../../components/encabezado.tsx';
import { Handoff } from '../../craft/index.tsx';
import { fecha, pesos } from '../../formato.ts';

/** «Factura A 0001-00000023» (o «Borrador de factura A»). */
export function tituloComprobante(c: {
  tipo: TipoComprobante;
  letra: string;
  puntoVenta: number;
  numero: number | null;
}): string {
  const tipo = TIPO_COMPROBANTE_NOMBRE[c.tipo];
  return c.numero === null
    ? `Borrador de ${tipo.toLowerCase()} ${c.letra}`
    : `${tipo} ${c.letra} ${numeroComprobante(c.puntoVenta, c.numero)}`;
}

const centavos = new Intl.NumberFormat('es-AR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Montos de comprobantes, con centavos: «$ 980.100,00» o «US$ 1.200,50». */
export const dinero = (n: number, moneda: string) =>
  `${moneda === 'USD' ? 'US$' : '$'} ${centavos.format(n)}`;

type FormComprobante = Omit<ComprobanteInput, 'items'> & { items: ItemComprobanteInput[] };

/**
 * Borrador de factura (nuevo o en edición) o nota de crédito/débito sobre una factura. En C y E
 * la alícuota no se usa: la API la deja en 0.
 */
export function ComprobanteModal({
  open,
  inicial,
  nota,
  onClose,
}: {
  open: boolean;
  inicial?: FormComprobante & { id: string; clienteFijo: boolean };
  nota?: { facturaId: string; tipo: 'nota_credito' | 'nota_debito' } | undefined;
  onClose: (id?: string) => void;
}) {
  const { message } = App.useApp();
  const clientes = useClientes(open && !nota);
  const talonarios = useTalonarios(!nota);
  const guardar = useGuardarComprobante();
  const crearNota = useCrearNota(nota?.facturaId ?? '');
  const [form] = Form.useForm<FormComprobante>();
  // Mientras se escribe, un ítem puede estar a medio cargar.
  const vistos = Form.useWatch('items', form) as
    (Partial<ItemComprobanteInput> | undefined)[] | undefined;
  const items = vistos ?? [];
  const neto = items.reduce((s, i) => s + (i?.cantidad ?? 0) * (i?.precioUnitario ?? 0), 0);
  const activos = (talonarios.data ?? []).filter((t) => t.activo);
  const titulo = nota
    ? `Nueva ${TIPO_COMPROBANTE_NOMBRE[nota.tipo].toLowerCase()}`
    : inicial
      ? 'Editar borrador'
      : 'Nuevo comprobante';
  const listo = (id?: string) => {
    onClose(id);
    void message.success('Borrador guardado');
  };
  const avisar = (e: Error) => {
    void message.error(e.message);
  };

  return (
    <Modal
      open={open}
      title={titulo}
      okText="Guardar borrador"
      cancelText="Cancelar"
      width={760}
      confirmLoading={guardar.isPending || crearNota.isPending}
      destroyOnHidden
      // Sin `preserve={false}`: con Form.List y el doble montaje de StrictMode borraba los
      // valores iniciales de los ítems. Se limpia al cerrar.
      afterClose={() => {
        form.resetFields();
      }}
      onCancel={() => {
        onClose();
      }}
      onOk={() => {
        form.submit();
      }}
    >
      <Form<FormComprobante>
        name={nota ? 'nota' : 'comprobante'}
        form={form}
        layout="vertical"
        initialValues={
          inicial ?? {
            moneda: 'ARS',
            talonarioId: activos[0]?.id,
            items: [{ cantidad: 1, alicuotaIva: 21 }],
          }
        }
        onFinish={({ items: lista, ...v }) => {
          if (nota) {
            crearNota.mutate(
              { tipo: nota.tipo, observaciones: v.observaciones, items: lista },
              {
                onSuccess: (r) => {
                  listo(r.id);
                },
                onError: avisar,
              },
            );
            return;
          }
          guardar.mutate(
            { ...v, items: lista, id: inicial?.id },
            {
              onSuccess: (r) => {
                listo(r?.id ?? inicial?.id);
              },
              onError: avisar,
            },
          );
        }}
      >
        {!nota && (
          <>
            <Form.Item name="clienteId" label="Cliente" rules={[{ required: true }]}>
              <Select
                showSearch={{ optionFilterProp: 'label' }}
                disabled={inicial?.clienteFijo === true}
                loading={clientes.isPending}
                options={(clientes.data ?? []).map((c) => ({ value: c.id, label: c.nombre }))}
              />
            </Form.Item>
            <Flex gap="middle" wrap>
              <Form.Item
                name="talonarioId"
                label="Talonario"
                rules={[{ required: true }]}
                style={{ flex: 1, minWidth: 220 }}
              >
                <Select
                  loading={talonarios.isPending}
                  options={activos.map((t) => ({
                    value: t.id,
                    label: `${numeroComprobante(t.puntoVenta, 1).slice(0, 4)} · ${t.descripcion}`,
                  }))}
                />
              </Form.Item>
              <Form.Item name="moneda" label="Moneda">
                <Segmented options={[...MONEDAS]} disabled={inicial?.clienteFijo === true} />
              </Form.Item>
            </Flex>
          </>
        )}
        <Typography.Text strong>Ítems</Typography.Text>
        <Form.List name="items">
          {(fields, { add, remove }) => (
            <Flex vertical gap={4} style={{ marginTop: 8 }}>
              {fields.map(({ key, name }) => (
                <Space key={key} align="start" wrap>
                  <Form.Item
                    name={[name, 'descripcion']}
                    rules={[{ required: true, min: 2, message: 'Falta la descripción' }]}
                  >
                    <Input
                      aria-label="Descripción"
                      placeholder="Descripción"
                      style={{ width: 260 }}
                    />
                  </Form.Item>
                  <Form.Item
                    name={[name, 'cantidad']}
                    rules={[{ required: true, message: 'Falta' }]}
                  >
                    <InputNumber
                      aria-label="Cantidad"
                      min={0.01}
                      placeholder="Cant."
                      style={{ width: 90 }}
                    />
                  </Form.Item>
                  <Form.Item
                    name={[name, 'precioUnitario']}
                    rules={[{ required: true, message: 'Falta' }]}
                  >
                    <InputNumber
                      aria-label="Precio unitario"
                      min={0}
                      prefix="$"
                      placeholder="Precio neto"
                      style={{ width: 150 }}
                    />
                  </Form.Item>
                  <Form.Item name={[name, 'alicuotaIva']}>
                    <Select
                      aria-label="Alícuota de IVA"
                      style={{ width: 96 }}
                      options={ALICUOTAS_IVA.map((a) => ({ value: a, label: `${String(a)} %` }))}
                    />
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
                    add({ cantidad: 1, alicuotaIva: 21 });
                  }}
                >
                  Agregar ítem
                </Button>
                <Typography.Text strong>Neto: {pesos(neto)}</Typography.Text>
              </Flex>
            </Flex>
          )}
        </Form.List>
        <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
          La letra sale de tu condición frente al IVA y la del cliente. En C y E no se discrimina
          IVA.
        </Typography.Paragraph>
        <Form.Item name="observaciones" label="Observaciones">
          <Input.TextArea rows={2} maxLength={500} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

/** Lo facturable de un proyecto: horas aprobadas e hitos cumplidos, todos elegidos de entrada. */
function ProyectoFacturable({
  f,
  talonarioId,
}: {
  f: Facturable;
  talonarioId?: string | undefined;
}) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const facturar = useFacturarProyecto();
  // Se guarda lo que se sacó, no lo elegido: si la lista cambia, lo elegido sale de la lista nueva.
  const [sinHoras, setSinHoras] = useState<string[]>([]);
  const [sinHitos, setSinHitos] = useState<string[]>([]);
  const horas = f.horas.map((h) => h.id).filter((id) => !sinHoras.includes(id));
  const hitos = f.hitos.map((h) => h.id).filter((id) => !sinHitos.includes(id));
  const monto =
    f.horas
      .filter((h) => horas.includes(h.id))
      .reduce((s, h) => s + minutosAHoras(h.minutos) * h.tarifaHora, 0) +
    f.hitos.filter((h) => hitos.includes(h.id)).reduce((s, h) => s + h.monto, 0) +
    f.gastos.reduce((s, g) => s + g.neto, 0);
  const minutos = f.horas.filter((h) => horas.includes(h.id)).reduce((s, h) => s + h.minutos, 0);

  return (
    <Card
      size="small"
      title={
        <Flex vertical>
          <Link to={`/app/proyectos/${f.proyecto.id}`}>{f.proyecto.nombre}</Link>
          <Typography.Text type="secondary" style={{ fontWeight: 400 }}>
            {f.cliente.nombre}
          </Typography.Text>
        </Flex>
      }
      extra={
        <Button
          type="primary"
          disabled={!talonarioId || horas.length + hitos.length + f.gastos.length === 0}
          loading={facturar.isPending}
          onClick={() => {
            if (!talonarioId) return;
            facturar.mutate(
              { proyectoId: f.proyecto.id, talonarioId, horaIds: horas, hitoIds: hitos },
              {
                onSuccess: ({ id }) => {
                  void message.success('Borrador armado');
                  void navigate(`/app/facturacion/${id}`);
                },
                onError: (e) => {
                  void message.error(e.message);
                },
              },
            );
          }}
        >
          Armar borrador · {pesos(monto)}
        </Button>
      }
      styles={{ body: { padding: 0 } }}
    >
      {f.horas.length > 0 && (
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          scroll={{ y: 240 }}
          rowSelection={{
            selectedRowKeys: horas,
            onChange: (k) => {
              setSinHoras(f.horas.map((h) => h.id).filter((id) => !k.includes(id)));
            },
            getCheckboxProps: (h) => ({ 'aria-label': `Facturar horas del ${h.fecha}` }),
          }}
          dataSource={f.horas}
          title={() => `Horas aprobadas · ${formatoHoras(minutos)} elegidas`}
          columns={[
            { title: 'Fecha', dataIndex: 'fecha', render: fecha, width: 110 },
            { title: 'Persona', dataIndex: 'usuario', responsive: ['md'] },
            { title: 'Descripción', dataIndex: 'descripcion' },
            { title: 'Horas', dataIndex: 'minutos', render: formatoHoras, align: 'right' },
            {
              title: 'Tarifa',
              dataIndex: 'tarifaHora',
              render: pesos,
              align: 'right',
              responsive: ['md'],
            },
          ]}
        />
      )}
      {f.hitos.length > 0 && (
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          rowSelection={{
            selectedRowKeys: hitos,
            onChange: (k) => {
              setSinHitos(f.hitos.map((h) => h.id).filter((id) => !k.includes(id)));
            },
            getCheckboxProps: (h) => ({ 'aria-label': `Facturar el hito ${h.nombre}` }),
          }}
          dataSource={f.hitos}
          title={() => 'Hitos cumplidos'}
          columns={[
            { title: 'Hito', dataIndex: 'nombre' },
            { title: 'Fecha', dataIndex: 'fecha', render: fecha },
            { title: 'Monto', dataIndex: 'monto', render: pesos, align: 'right' },
          ]}
        />
      )}
      {f.gastos.length > 0 && (
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={f.gastos}
          title={() => 'Gastos re-facturables (van todos)'}
          columns={[
            { title: 'Fecha', dataIndex: 'fecha', render: fecha, width: 110 },
            { title: 'Proveedor', dataIndex: 'proveedor', responsive: ['md'] },
            { title: 'Descripción', dataIndex: 'descripcion' },
            { title: 'A facturar', dataIndex: 'neto', render: pesos, align: 'right' },
          ]}
        />
      )}
    </Card>
  );
}

function ParaFacturar() {
  const facturable = useFacturable();
  const talonarios = useTalonarios();
  const activos = (talonarios.data ?? []).filter((t) => t.activo);
  const [elegido, setElegido] = useState<string>();
  const talonarioId = elegido ?? activos[0]?.id;
  if (facturable.isPending) return <Card loading />;
  return (
    <Flex vertical gap="middle">
      {!talonarios.isPending && activos.length === 0 && (
        <Alert
          type="warning"
          showIcon
          title="No hay talonarios activos"
          description={
            <>
              Creá uno en <Link to="/app/configuracion">Configuración</Link> para poder facturar.
            </>
          }
        />
      )}
      {activos.length > 1 && (
        <Flex align="center" gap="small">
          <Typography.Text id="talonario-para-facturar">Talonario:</Typography.Text>
          <Select
            aria-labelledby="talonario-para-facturar"
            value={talonarioId}
            onChange={setElegido}
            style={{ minWidth: 240 }}
            options={activos.map((t) => ({
              value: t.id,
              label: `${numeroComprobante(t.puntoVenta, 1).slice(0, 4)} · ${t.descripcion}`,
            }))}
          />
        </Flex>
      )}
      {(facturable.data ?? []).length === 0 ? (
        <Card>
          <Empty description="No hay horas aprobadas ni hitos cumplidos sin facturar." />
        </Card>
      ) : (
        (facturable.data ?? []).map((f) => (
          <ProyectoFacturable key={f.proyecto.id} f={f} talonarioId={talonarioId} />
        ))
      )}
    </Flex>
  );
}

/** P3 · Facturación: comprobantes emitidos y en borrador, y lo pendiente de facturar. */
export function Facturacion() {
  const sesion = useOutletContext<Sesion>();
  const navigate = useNavigate();
  const comprobantes = useComprobantes();
  const [nuevo, setNuevo] = useState(false);
  const editable = sesion.permisos.facturacion === 'editar';

  const columnas: TableColumnsType<ComprobanteResumen> = [
    {
      title: 'Comprobante',
      key: 'comprobante',
      render: (_: unknown, c) => (
        <Link to={`/app/facturacion/${c.id}`}>{tituloComprobante(c)}</Link>
      ),
    },
    { title: 'Cliente', dataIndex: ['cliente', 'nombre'] },
    {
      title: 'Proyecto',
      dataIndex: ['proyecto', 'nombre'],
      responsive: ['lg'],
      render: (n?: string) => n ?? '—',
    },
    { title: 'Fecha', dataIndex: 'fecha', render: fecha, responsive: ['md'] },
    {
      title: 'Total',
      dataIndex: 'total',
      align: 'right',
      render: (t: number, c) =>
        c.tipo === 'nota_credito' ? `− ${dinero(t, c.moneda)}` : dinero(t, c.moneda),
    },
    {
      title: 'Estado',
      key: 'estado',
      render: (_: unknown, c) =>
        c.estado === 'borrador' ? (
          <Tag>Borrador</Tag>
        ) : c.enviadoEl ? (
          <Tag color="success">Enviado</Tag>
        ) : (
          <Tag color="processing">Emitido</Tag>
        ),
    },
  ];

  const lista = (
    <Card styles={{ body: { padding: 0 } }}>
      <Handoff loading={comprobantes.isPending} skeleton={<Table loading columns={columnas} />}>
        <Table<ComprobanteResumen>
          rowKey="id"
          columns={columnas}
          dataSource={comprobantes.data ?? []}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          locale={{ emptyText: 'Todavía no hay comprobantes' }}
        />
      </Handoff>
    </Card>
  );

  return (
    <Flex vertical gap="large">
      <Encabezado
        titulo="Facturación"
        bajada="Del trabajo hecho a la factura: horas aprobadas, hitos y comprobantes de demostración."
        extra={
          editable && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setNuevo(true);
              }}
            >
              Nuevo comprobante
            </Button>
          )
        }
      />
      {editable ? (
        <Tabs
          items={[
            { key: 'comprobantes', label: 'Comprobantes', children: lista },
            { key: 'facturar', label: 'Para facturar', children: <ParaFacturar /> },
          ]}
        />
      ) : (
        lista
      )}
      <ComprobanteModal
        open={nuevo}
        onClose={(id) => {
          setNuevo(false);
          if (id) void navigate(`/app/facturacion/${id}`);
        }}
      />
    </Flex>
  );
}
