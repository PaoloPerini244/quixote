import {
  ARCHIVO_MAX_BYTES,
  CATEGORIAS_GASTO,
  CATEGORIA_GASTO_NOMBRE,
  TIPOS_ARCHIVO,
  type CategoriaGasto,
  type Gasto,
  type PagadoPor,
  type Sesion,
  REFACTURAR_COMO,
  REFACTURAR_COMO_NOMBRE,
  type RefacturarComo,
} from '@quixote/shared';
import {
  PaperClipOutlined,
  PlusOutlined,
  UploadOutlined,
  WarningOutlined,
} from '@ant-design/icons';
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
  Popconfirm,
  Radio,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload,
  type TableColumnsType,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useOutletContext } from 'react-router';
import {
  subirArchivo,
  useBorrarGasto,
  useGastos,
  useGuardarGasto,
  useReintegrar,
  useRevisarGasto,
} from '../../api/cobranzas.ts';
import { useProyectos } from '../../api/negocio.ts';
import { Encabezado } from '../../components/encabezado.tsx';
import { Handoff } from '../../craft/index.tsx';
import { fecha, hoy, pesos } from '../../formato.ts';
import { dinero } from './facturacion.tsx';

const totalEn = (gs: Gasto[], moneda: Gasto['moneda']) =>
  gs.filter((g) => g.moneda === moneda).reduce((s, g) => s + g.total, 0);

/** Pesos y dólares no se suman: «$ 150.000 + US$ 100,00». */
const sumaDe = (gs: Gasto[]) => {
  const usd = totalEn(gs, 'USD');
  if (usd === 0) return pesos(totalEn(gs, 'ARS'));
  const ars = totalEn(gs, 'ARS');
  return ars === 0 ? dinero(usd, 'USD') : `${pesos(ars)} + ${dinero(usd, 'USD')}`;
};

interface FormGasto {
  fecha: Dayjs;
  proveedor: string;
  cuit?: string;
  descripcion: string;
  categoria: CategoriaGasto;
  neto: number;
  iva?: number;
  proyectoId?: string;
  refacturable: boolean;
  refacturarComo: RefacturarComo;
  pagadoPor: PagadoPor;
}

/** Cargar o corregir un gasto, con la foto o el PDF del comprobante. */
function GastoModal({ gasto, onClose }: { gasto: Gasto | 'nuevo' | null; onClose: () => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm<FormGasto>();
  const proyectos = useProyectos();
  const guardar = useGuardarGasto();
  const refacturable = (Form.useWatch('refacturable', form) as boolean | undefined) ?? false;
  const inicial = gasto === 'nuevo' ? null : gasto;
  const [archivo, setArchivo] = useState<{ id: string; nombre: string } | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const simbolo = inicial?.moneda === 'USD' ? 'US$' : '$';
  const adjunto = archivo ?? inicial?.archivo ?? null;

  return (
    <Modal
      open={gasto !== null}
      title={inicial ? 'Editar gasto' : 'Nuevo gasto'}
      okText="Guardar"
      cancelText="Cancelar"
      width={640}
      confirmLoading={guardar.isPending}
      okButtonProps={{ disabled: subiendo }}
      destroyOnHidden
      afterClose={() => {
        setArchivo(null);
      }}
      onCancel={onClose}
      onOk={() => {
        form.submit();
      }}
    >
      <Form<FormGasto>
        name="gasto"
        form={form}
        layout="vertical"
        preserve={false}
        initialValues={
          inicial
            ? {
                ...inicial,
                fecha: dayjs(inicial.fecha),
                cuit: inicial.cuit ?? undefined,
                proyectoId: inicial.proyecto?.id,
              }
            : {
                fecha: dayjs(hoy()),
                categoria: 'otros',
                iva: 0,
                refacturable: false,
                refacturarComo: 'servicio',
                pagadoPor: 'empresa',
              }
        }
        onFinish={(v) => {
          guardar.mutate(
            {
              id: inicial?.id,
              ...v,
              fecha: v.fecha.format('YYYY-MM-DD'),
              iva: v.iva ?? 0,
              // El formulario no la muestra: un gasto en dólares sigue en dólares.
              moneda: inicial?.moneda ?? 'ARS',
              proyectoId: v.proyectoId ?? null,
              archivoId: adjunto?.id ?? null,
            },
            {
              onSuccess: () => {
                void message.success('Gasto guardado');
                onClose();
              },
              onError: (e) => {
                void message.error(e.message);
              },
            },
          );
        }}
      >
        <Form.Item label="Comprobante">
          <Space wrap>
            <Upload
              accept={TIPOS_ARCHIVO.join(',')}
              showUploadList={false}
              customRequest={({ file, onSuccess, onError }) => {
                const f = file as File;
                if (f.size > ARCHIVO_MAX_BYTES) {
                  const err = new Error('El archivo pesa más de 5 MB.');
                  void message.error(err.message);
                  onError?.(err);
                  return;
                }
                setSubiendo(true);
                subirArchivo(f)
                  .then((r) => {
                    setArchivo(r);
                    onSuccess?.(r);
                  })
                  .catch((e: unknown) => {
                    const err = e as Error;
                    void message.error(err.message);
                    onError?.(err);
                  })
                  .finally(() => {
                    setSubiendo(false);
                  });
              }}
            >
              <Button icon={<UploadOutlined />} loading={subiendo}>
                {adjunto ? 'Cambiar foto o PDF' : 'Subir foto o PDF'}
              </Button>
            </Upload>
            {adjunto && (
              <Typography.Text type="secondary">
                <PaperClipOutlined /> {adjunto.nombre}
              </Typography.Text>
            )}
          </Space>
        </Form.Item>
        <Flex gap="middle" wrap>
          <Form.Item name="fecha" label="Fecha" rules={[{ required: true }]} style={{ flex: 1 }}>
            <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="proveedor"
            label="Proveedor"
            rules={[{ required: true, min: 2 }]}
            style={{ flex: 2, minWidth: 200 }}
          >
            <Input maxLength={120} />
          </Form.Item>
          <Form.Item name="cuit" label="CUIT (opcional)" style={{ flex: 1, minWidth: 150 }}>
            <Input maxLength={13} />
          </Form.Item>
        </Flex>
        <Form.Item name="descripcion" label="Descripción" rules={[{ required: true, min: 2 }]}>
          <Input maxLength={300} />
        </Form.Item>
        <Flex gap="middle" wrap>
          <Form.Item name="categoria" label="Categoría" style={{ flex: 2, minWidth: 200 }}>
            <Select
              options={CATEGORIAS_GASTO.map((c) => ({
                value: c,
                label: CATEGORIA_GASTO_NOMBRE[c],
              }))}
            />
          </Form.Item>
          <Form.Item name="neto" label="Neto" rules={[{ required: true }]} style={{ flex: 1 }}>
            <InputNumber min={0} precision={2} prefix={simbolo} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="iva" label="IVA" style={{ flex: 1 }}>
            <InputNumber min={0} precision={2} prefix={simbolo} style={{ width: '100%' }} />
          </Form.Item>
        </Flex>
        <Flex gap="middle" wrap align="end">
          <Form.Item
            name="proyectoId"
            label="Proyecto (opcional)"
            style={{ flex: 2, minWidth: 220 }}
          >
            <Select
              allowClear
              loading={proyectos.isPending}
              options={(proyectos.data ?? []).map((p) => ({ value: p.id, label: p.nombre }))}
            />
          </Form.Item>
          <Form.Item
            name="refacturable"
            label="Re-facturar al cliente"
            valuePropName="checked"
            style={{ flex: 1 }}
          >
            <Switch />
          </Form.Item>
        </Flex>
        {/* Sigue montado aunque no se vea: así no se pierde lo elegido. */}
        <Form.Item
          name="refacturarComo"
          label="¿Cómo se lo cobrás al cliente?"
          extra="Como parte del servicio suma IVA del 21 %; por cuenta del cliente, devuelve justo lo que pagaste."
          hidden={!refacturable}
        >
          <Radio.Group
            options={REFACTURAR_COMO.map((r) => ({ value: r, label: REFACTURAR_COMO_NOMBRE[r] }))}
          />
        </Form.Item>
        <Form.Item name="pagadoPor" label="¿Quién lo pagó?">
          <Radio.Group
            optionType="button"
            options={[
              { value: 'empresa', label: 'La empresa' },
              { value: 'empleado', label: 'Yo, de mi bolsillo (reintegro)' },
            ]}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

const ESTADO_TAG: Record<Gasto['estado'], { color: string; texto: string }> = {
  pendiente: { color: 'processing', texto: 'Para aprobar' },
  aprobado: { color: 'success', texto: 'Aprobado' },
  rechazado: { color: 'error', texto: 'Rechazado' },
};

export function Gastos() {
  const sesion = useOutletContext<Sesion>();
  const { message, modal } = App.useApp();
  const editable = sesion.permisos.gastos === 'editar';
  const rol = sesion.viendoComo.rol;
  const yo = sesion.viendoComo.id;
  const administra = rol === 'duenio' || rol === 'administrador' || rol === 'finanzas';
  const gastos = useGastos();
  const revisar = useRevisarGasto();
  const reintegrar = useReintegrar();
  const borrar = useBorrarGasto();
  const [editando, setEditando] = useState<Gasto | 'nuevo' | null>(null);
  const lista = gastos.data ?? [];

  const avisar = (p: Promise<unknown>, ok: string) =>
    p.then(
      () => void message.success(ok),
      (e: unknown) => void message.error((e as Error).message),
    );

  const rechazar = (g: Gasto) => {
    let motivo = '';
    modal.confirm({
      title: `Rechazar «${g.descripcion}»`,
      content: (
        <Input.TextArea
          aria-label="Motivo del rechazo"
          placeholder="Contá por qué lo rechazás"
          maxLength={300}
          onChange={(e) => {
            motivo = e.target.value;
          }}
        />
      ),
      okText: 'Rechazar',
      okButtonProps: { danger: true },
      cancelText: 'Cancelar',
      onOk: () =>
        avisar(revisar.mutateAsync({ id: g.id, aprobar: false, motivo }), 'Gasto rechazado'),
    });
  };

  const columnas: TableColumnsType<Gasto> = [
    { title: 'Fecha', dataIndex: 'fecha', render: fecha, width: 110 },
    {
      title: 'Gasto',
      key: 'gasto',
      render: (_: unknown, g) => (
        <Flex vertical>
          <span>
            {g.descripcion}{' '}
            {g.posibleDuplicado && (
              <Tooltip title="Hay otro gasto con el mismo proveedor, fecha y total">
                <WarningOutlined
                  aria-label="Posible duplicado"
                  style={{ color: 'var(--ant-color-warning)' }}
                />
              </Tooltip>
            )}
          </span>
          <Typography.Text type="secondary">
            {g.proveedor} · {CATEGORIA_GASTO_NOMBRE[g.categoria]}
          </Typography.Text>
        </Flex>
      ),
    },
    {
      title: 'Proyecto',
      key: 'proyecto',
      responsive: ['lg'],
      render: (_: unknown, g) =>
        g.proyecto ? (
          <Flex vertical>
            <span>{g.proyecto.nombre}</span>
            {g.refacturable && (
              <Typography.Text type="secondary">
                {g.facturadoEn ? 'Re-facturado' : 'Se re-factura'}
                {g.refacturarComo === 'cuenta_cliente' && ' sin IVA'}
              </Typography.Text>
            )}
          </Flex>
        ) : (
          '—'
        ),
    },
    { title: 'Cargó', dataIndex: ['usuario', 'nombre'], responsive: ['md'] },
    { title: 'Total', key: 'total', align: 'right', render: (_: unknown, g) => sumaDe([g]) },
    {
      title: 'Estado',
      key: 'estado',
      render: (_: unknown, g) => (
        <Flex vertical gap={4} align="start">
          <Tooltip title={g.motivoRechazo}>
            <Tag color={ESTADO_TAG[g.estado].color}>{ESTADO_TAG[g.estado].texto}</Tag>
          </Tooltip>
          {g.reintegro === 'pendiente' && <Tag color="warning">Reintegro pendiente</Tag>}
          {g.reintegro === 'reintegrado' && <Tag>Reintegrado</Tag>}
        </Flex>
      ),
    },
    {
      title: '',
      key: 'acciones',
      render: (_: unknown, g) => (
        <Space wrap size="small">
          {g.archivo && (
            <Button
              size="small"
              icon={<PaperClipOutlined />}
              href={`/api/archivos/${g.archivo.id}`}
              target="_blank"
              aria-label={`Ver comprobante de ${g.descripcion}`}
            />
          )}
          {editable &&
            g.estado === 'pendiente' &&
            (administra || (rol === 'lider' && g.usuario.id !== yo)) && (
              <>
                <Button
                  size="small"
                  type="primary"
                  onClick={() =>
                    void avisar(revisar.mutateAsync({ id: g.id, aprobar: true }), 'Gasto aprobado')
                  }
                >
                  Aprobar
                </Button>
                <Button
                  size="small"
                  onClick={() => {
                    rechazar(g);
                  }}
                >
                  Rechazar
                </Button>
              </>
            )}
          {editable && administra && g.reintegro === 'pendiente' && (
            <Button
              size="small"
              onClick={() => void avisar(reintegrar.mutateAsync(g.id), 'Reintegro marcado')}
            >
              Reintegrado
            </Button>
          )}
          {editable && g.estado !== 'aprobado' && (administra || g.usuario.id === yo) && (
            <>
              <Button
                size="small"
                onClick={() => {
                  setEditando(g);
                }}
              >
                Editar
              </Button>
              <Popconfirm
                title="¿Borrar el gasto?"
                okText="Borrar"
                cancelText="Cancelar"
                onConfirm={() => {
                  void avisar(borrar.mutateAsync(g.id), 'Gasto borrado');
                }}
              >
                <Button size="small" danger>
                  Borrar
                </Button>
              </Popconfirm>
            </>
          )}
        </Space>
      ),
    },
  ];

  const aprobados = lista.filter((g) => g.estado === 'aprobado');
  const porCategoria = CATEGORIAS_GASTO.map((c) => ({
    c,
    gastos: aprobados.filter((g) => g.categoria === c),
  }))
    .filter((x) => x.gastos.length > 0)
    .sort((a, b) => totalEn(b.gastos, 'ARS') - totalEn(a.gastos, 'ARS'));

  return (
    <Flex vertical gap="large">
      <Encabezado
        titulo="Gastos"
        bajada="Lo que se gasta en la empresa y en cada proyecto: comprobante, aprobación y reintegro."
        extra={
          editable && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setEditando('nuevo');
              }}
            >
              Nuevo gasto
            </Button>
          )
        }
      />
      <Flex gap="middle" wrap>
        <Card size="small" style={{ flex: '1 1 180px' }}>
          <Statistic
            title="Para aprobar"
            value={lista.filter((g) => g.estado === 'pendiente').length}
            loading={gastos.isPending}
          />
        </Card>
        <Card size="small" style={{ flex: '1 1 180px' }}>
          <Statistic
            title="Reintegros pendientes"
            value={sumaDe(lista.filter((g) => g.reintegro === 'pendiente'))}
            loading={gastos.isPending}
          />
        </Card>
        <Card size="small" style={{ flex: '1 1 180px' }}>
          <Statistic title="Aprobado" value={sumaDe(aprobados)} loading={gastos.isPending} />
        </Card>
        <Card size="small" style={{ flex: '2 1 280px' }}>
          <Typography.Text type="secondary">Por categoría</Typography.Text>
          <Flex gap="small" wrap style={{ marginTop: 8 }}>
            {porCategoria.length
              ? porCategoria.map((x) => (
                  <Tag key={x.c}>
                    {CATEGORIA_GASTO_NOMBRE[x.c]}: {sumaDe(x.gastos)}
                  </Tag>
                ))
              : '—'}
          </Flex>
        </Card>
      </Flex>
      <Card styles={{ body: { padding: 0 } }}>
        <Handoff loading={gastos.isPending} skeleton={<Table loading columns={columnas} />}>
          <Table<Gasto>
            rowKey="id"
            columns={columnas}
            dataSource={lista}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
            locale={{ emptyText: 'Todavía no hay gastos' }}
          />
        </Handoff>
      </Card>
      <GastoModal
        gasto={editando}
        onClose={() => {
          setEditando(null);
        }}
      />
    </Flex>
  );
}
