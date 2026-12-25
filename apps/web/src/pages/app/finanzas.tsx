import {
  CATEGORIAS_GASTO,
  CATEGORIA_GASTO_NOMBRE,
  CONCEPTOS_MOVIMIENTO,
  CONCEPTO_MOVIMIENTO_NOMBRE,
  TIPOS_CUENTA,
  TIPO_CUENTA_NOMBRE,
  TIPO_PAREJA_NOMBRE,
  type Candidato,
  type CategoriaGasto,
  type ConceptoMovimiento,
  type CuentaFondos,
  type MovimientoBanco,
  type Sesion,
  type TipoCuenta,
} from '@quixote/shared';
import { CheckOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import {
  Alert,
  App,
  Button,
  Card,
  DatePicker,
  Empty,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Segmented,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  Upload,
  type TableColumnsType,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useOutletContext } from 'react-router';
import {
  subirExtracto,
  useBorrarMovimiento,
  useCandidatos,
  useConciliacion,
  useConciliar,
  useCuentasFondos,
  useDesconciliar,
  useExplicar,
  useFlujo,
  useGastoDesdeMovimiento,
  useGuardarCuenta,
  useMovimientoManual,
} from '../../api/finanzas.ts';
import { Encabezado } from '../../components/encabezado.tsx';
import { Handoff } from '../../craft/index.tsx';
import { fecha, hoy, pesos } from '../../formato.ts';

/** Los movimientos del banco llevan centavos (comisiones, impuestos). */
const importeFmt = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' });
const importe = (n: number) => importeFmt.format(n);
const Importe = ({ n }: { n: number }) => (
  <Typography.Text type={n < 0 ? 'danger' : 'success'} style={{ whiteSpace: 'nowrap' }}>
    {importe(n)}
  </Typography.Text>
);
const cents = (n: number) => Math.round(n * 100);

/** Arma la pareja para `POST /finanzas/conciliar`. */
const pareja = (movimientoId: string, elegidos: Candidato[], automatico = false) => ({
  movimientoId,
  cobros: elegidos.filter((c) => c.tipo === 'cobro').map((c) => c.id),
  gastos: elegidos.filter((c) => c.tipo !== 'cobro').map((c) => c.id),
  automatico,
});

export function Finanzas() {
  const sesion = useOutletContext<Sesion>();
  const editable = sesion.permisos.finanzas === 'editar';
  return (
    <Flex vertical gap="large">
      <Encabezado
        titulo="Finanzas"
        bajada="Bancos y cajas, extractos conciliados con cobros y gastos, y el flujo de fondos."
      />
      <Tabs
        items={[
          {
            key: 'conciliacion',
            label: 'Conciliación',
            children: <Conciliacion editable={editable} />,
          },
          { key: 'cuentas', label: 'Bancos y cajas', children: <Cuentas editable={editable} /> },
          { key: 'flujo', label: 'Flujo de fondos', children: <Flujo /> },
        ]}
      />
    </Flex>
  );
}

// --- Conciliación ------------------------------------------------------------------------------

function Conciliacion({ editable }: { editable: boolean }) {
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const cuentas = useCuentasFondos();
  const [elegida, setCuentaId] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<'pendientes' | 'todos'>('pendientes');
  const [subiendo, setSubiendo] = useState(false);
  const [eligiendo, setEligiendo] = useState<MovimientoBanco | null>(null);
  const [explicando, setExplicando] = useState<MovimientoBanco | null>(null);
  const [gastando, setGastando] = useState<MovimientoBanco | null>(null);
  const [manual, setManual] = useState(false);
  // Por defecto, la primera cuenta activa (los bancos primero).
  const activas = (cuentas.data ?? []).filter((c) => c.activa);
  const cuentaId =
    elegida ??
    (activas.find((c) => c.tipo === 'banco') ?? activas[0] ?? cuentas.data?.[0])?.id ??
    null;
  const datos = useConciliacion(cuentaId);
  const conciliar = useConciliar();
  const desconciliar = useDesconciliar();
  const borrar = useBorrarMovimiento();

  const avisar = (p: Promise<unknown>, ok: string) =>
    p.then(
      () => void message.success(ok),
      (e: unknown) => void message.error((e as Error).message),
    );

  if (cuentas.data && cuentas.data.length === 0) {
    return (
      <Card>
        <Empty description="Primero cargá un banco o una caja en «Bancos y cajas»." />
      </Card>
    );
  }

  const movimientos = datos.data?.movimientos ?? [];
  const lista =
    filtro === 'pendientes' ? movimientos.filter((m) => m.estado === 'pendiente') : movimientos;
  const exactas = movimientos.filter((m) => m.estado === 'pendiente' && m.sugerencia);
  const resumen = datos.data?.resumen;

  const confirmarExactas = () => {
    modal.confirm({
      title: `Confirmar ${String(exactas.length)} parejas exactas`,
      content: 'Mismo importe y fecha cercana. Revisalas antes: después se pueden desconciliar.',
      okText: 'Confirmar',
      onOk: () =>
        avisar(
          conciliar.mutateAsync({
            parejas: exactas.map((m) => pareja(m.id, m.sugerencia ? [m.sugerencia] : [], true)),
          }),
          'Movimientos conciliados',
        ),
    });
  };

  const columnas: TableColumnsType<MovimientoBanco> = [
    { title: 'Fecha', dataIndex: 'fecha', width: 110, render: (f: string) => fecha(f) },
    {
      title: 'Movimiento',
      render: (_, m) => (
        <Flex vertical>
          <Typography.Text>{m.descripcion}</Typography.Text>
          {m.referencia && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              Ref. {m.referencia}
            </Typography.Text>
          )}
        </Flex>
      ),
    },
    {
      title: 'Importe',
      dataIndex: 'importe',
      align: 'right',
      width: 150,
      render: (n: number) => <Importe n={n} />,
    },
    {
      title: 'Pareja',
      render: (_, m) => {
        if (m.estado === 'conciliado') {
          return (
            <Flex gap={4} wrap>
              {m.parejas.map((p) => (
                <Tag key={p.id} color="success">
                  {TIPO_PAREJA_NOMBRE[p.tipo]}: {p.descripcion}
                </Tag>
              ))}
              {m.automatico && <Tag>Pareo exacto</Tag>}
            </Flex>
          );
        }
        if (m.estado === 'explicado') {
          return (
            <Flex vertical>
              <Tag color="processing">
                {m.concepto ? CONCEPTO_MOVIMIENTO_NOMBRE[m.concepto] : 'Explicado'}
              </Tag>
              {m.nota && <Typography.Text type="secondary">{m.nota}</Typography.Text>}
            </Flex>
          );
        }
        if (m.sugerencia) {
          return (
            <Space wrap>
              <Tag color="warning">Pareja exacta</Tag>
              <Typography.Text>
                {TIPO_PAREJA_NOMBRE[m.sugerencia.tipo]}: {m.sugerencia.descripcion} (
                {fecha(m.sugerencia.fecha)})
              </Typography.Text>
            </Space>
          );
        }
        return m.opciones.length > 1 ? (
          <Tag color="warning">{m.opciones.length} opciones con el mismo importe</Tag>
        ) : (
          <Typography.Text type="secondary">Sin pareja</Typography.Text>
        );
      },
    },
    ...(editable
      ? [
          {
            title: '',
            key: 'acciones',
            width: 280,
            render: (_: unknown, m: MovimientoBanco) =>
              m.estado === 'pendiente' ? (
                <Space wrap size={4}>
                  {m.sugerencia && (
                    <Button
                      size="small"
                      type="primary"
                      icon={<CheckOutlined />}
                      onClick={() =>
                        void avisar(
                          conciliar.mutateAsync({
                            parejas: [pareja(m.id, m.sugerencia ? [m.sugerencia] : [], true)],
                          }),
                          'Movimiento conciliado',
                        )
                      }
                    >
                      Confirmar
                    </Button>
                  )}
                  <Button
                    size="small"
                    onClick={() => {
                      setEligiendo(m);
                    }}
                  >
                    Elegir
                  </Button>
                  <Button
                    size="small"
                    onClick={() => {
                      setExplicando(m);
                    }}
                  >
                    Explicar
                  </Button>
                  {m.importe < 0 && (
                    <Button
                      size="small"
                      onClick={() => {
                        setGastando(m);
                      }}
                    >
                      {m.gastoSugerido ? 'Crear gasto sugerido' : 'Crear gasto'}
                    </Button>
                  )}
                  {m.gastoSugerido && (
                    <Tooltip title={`Lo sugirió la regla «${m.gastoSugerido.regla}»`}>
                      <Tag color="processing">Sugerido: {m.gastoSugerido.descripcion}</Tag>
                    </Tooltip>
                  )}
                  <Popconfirm
                    title="¿Borrar el movimiento?"
                    okText="Borrar"
                    onConfirm={() => {
                      void avisar(borrar.mutateAsync(m.id), 'Movimiento borrado');
                    }}
                  >
                    <Button size="small" type="text" danger>
                      Borrar
                    </Button>
                  </Popconfirm>
                </Space>
              ) : (
                <Popconfirm
                  title="¿Volver a dejarlo pendiente?"
                  description="Las parejas quedan libres para otro movimiento."
                  okText="Desconciliar"
                  onConfirm={() => {
                    void avisar(desconciliar.mutateAsync(m.id), 'Movimiento pendiente otra vez');
                  }}
                >
                  <Button size="small" type="text">
                    Desconciliar
                  </Button>
                </Popconfirm>
              ),
          },
        ]
      : []),
  ];

  return (
    <Flex vertical gap="middle">
      <Flex gap="small" wrap align="center">
        <Select
          aria-label="Cuenta"
          style={{ minWidth: 260 }}
          loading={cuentas.isPending}
          value={cuentaId}
          onChange={setCuentaId}
          options={(cuentas.data ?? []).map((c) => ({
            value: c.id,
            label: `${c.nombre}${c.activa ? '' : ' (inactiva)'}`,
          }))}
        />
        {editable && cuentaId && (
          <>
            <Upload
              accept=".csv,.txt,.ofx,text/csv"
              showUploadList={false}
              customRequest={({ file, onSuccess, onError }) => {
                setSubiendo(true);
                subirExtracto(cuentaId, file as File)
                  .then((r) => {
                    onSuccess?.(r);
                    void datos.refetch();
                    void cuentas.refetch();
                    void client.invalidateQueries({ queryKey: ['flujo'] });
                    modal.info({
                      title: 'Extracto importado',
                      content: (
                        <Flex vertical gap={4}>
                          <span>
                            {r.nuevos} movimientos nuevos
                            {r.repetidos ? `, ${String(r.repetidos)} ya estaban cargados` : ''}.
                          </span>
                          {r.errores.length > 0 && (
                            <Alert
                              type="warning"
                              showIcon
                              title="Filas que no se leyeron"
                              description={r.errores.slice(0, 5).join(' ')}
                            />
                          )}
                        </Flex>
                      ),
                    });
                  })
                  .catch((e: unknown) => {
                    onError?.(e as Error);
                    void message.error((e as Error).message);
                  })
                  .finally(() => {
                    setSubiendo(false);
                  });
              }}
            >
              <Button icon={<UploadOutlined />} loading={subiendo}>
                Subir extracto (CSV u OFX)
              </Button>
            </Upload>
            <Button
              icon={<PlusOutlined />}
              onClick={() => {
                setManual(true);
              }}
            >
              Movimiento a mano
            </Button>
          </>
        )}
      </Flex>

      <Flex gap="middle" wrap>
        <Card size="small" style={{ flex: '1 1 160px' }}>
          <Statistic
            title="Saldo"
            value={importe(datos.data?.cuenta.saldo ?? 0)}
            loading={datos.isPending}
          />
        </Card>
        <Card size="small" style={{ flex: '1 1 160px' }}>
          <Statistic
            title="Pendientes"
            value={resumen?.pendientes ?? 0}
            loading={datos.isPending}
          />
        </Card>
        <Card size="small" style={{ flex: '1 1 160px' }}>
          <Statistic
            title="Conciliados o explicados"
            value={(resumen?.conciliados ?? 0) + (resumen?.explicados ?? 0)}
            suffix={`/ ${String(resumen?.total ?? 0)}`}
            loading={datos.isPending}
          />
        </Card>
        <Card size="small" style={{ flex: '1 1 160px' }}>
          <Statistic
            title="Por pareo exacto"
            value={resumen?.automaticos ?? 0}
            suffix="%"
            loading={datos.isPending}
          />
        </Card>
      </Flex>

      <Flex gap="small" wrap align="center" justify="space-between">
        <Segmented
          value={filtro}
          onChange={setFiltro}
          options={[
            { value: 'pendientes', label: `Pendientes (${String(resumen?.pendientes ?? 0)})` },
            { value: 'todos', label: 'Todos' },
          ]}
        />
        {editable && exactas.length > 0 && (
          <Button
            type="primary"
            icon={<CheckOutlined />}
            onClick={confirmarExactas}
            loading={conciliar.isPending}
          >
            Confirmar {exactas.length} parejas exactas
          </Button>
        )}
      </Flex>

      <Card styles={{ body: { padding: 0 } }}>
        <Handoff loading={datos.isPending} skeleton={<Table loading columns={columnas} />}>
          <Table<MovimientoBanco>
            rowKey="id"
            columns={columnas}
            dataSource={lista}
            pagination={{ pageSize: 50, hideOnSinglePage: true }}
            scroll={{ x: 900 }}
            locale={{
              emptyText:
                filtro === 'pendientes'
                  ? 'No hay movimientos pendientes: está todo conciliado.'
                  : 'Sin movimientos todavía.',
            }}
          />
        </Handoff>
      </Card>

      <ElegirModal
        key={eligiendo?.id ?? 'ninguno'}
        movimiento={eligiendo}
        onClose={() => {
          setEligiendo(null);
        }}
      />
      <ExplicarModal
        movimiento={explicando}
        onClose={() => {
          setExplicando(null);
        }}
      />
      <GastoModal
        movimiento={gastando}
        onClose={() => {
          setGastando(null);
        }}
      />
      {cuentaId && (
        <ManualModal
          open={manual}
          cuentaId={cuentaId}
          onClose={() => {
            setManual(false);
          }}
        />
      )}
    </Flex>
  );
}

/** Elegir a mano una o varias parejas (varios pagos juntos): tienen que sumar el importe exacto. */
function ElegirModal({
  movimiento,
  onClose,
}: {
  movimiento: MovimientoBanco | null;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const candidatos = useCandidatos(movimiento?.id ?? null);
  const conciliar = useConciliar();
  const [elegidos, setElegidos] = useState<string[]>([]);
  const lista = candidatos.data ?? [];
  const suma = lista
    .filter((c) => elegidos.includes(`${c.tipo}:${c.id}`))
    .reduce((s, c) => s + cents(c.importe), 0);
  const diferencia = movimiento ? cents(movimiento.importe) - suma : 0;
  return (
    <Modal
      title="Elegir parejas"
      open={movimiento !== null}
      onCancel={onClose}
      width={760}
      destroyOnHidden
      okText="Conciliar"
      okButtonProps={{
        disabled: elegidos.length === 0 || diferencia !== 0,
        loading: conciliar.isPending,
      }}
      onOk={() => {
        if (!movimiento) return;
        conciliar
          .mutateAsync({
            parejas: [
              pareja(
                movimiento.id,
                lista.filter((c) => elegidos.includes(`${c.tipo}:${c.id}`)),
              ),
            ],
          })
          .then(() => {
            void message.success('Movimiento conciliado');
            onClose();
          })
          .catch((e: unknown) => void message.error((e as Error).message));
      }}
    >
      {movimiento && (
        <Flex vertical gap="small">
          <Typography.Text>
            {fecha(movimiento.fecha)} · {movimiento.descripcion} ·{' '}
            <Importe n={movimiento.importe} />
          </Typography.Text>
          <Table<Candidato>
            size="small"
            rowKey={(c) => `${c.tipo}:${c.id}`}
            loading={candidatos.isPending}
            dataSource={lista}
            pagination={false}
            scroll={{ y: 320 }}
            rowSelection={{
              selectedRowKeys: elegidos,
              onChange: (keys) => {
                setElegidos(keys.map(String));
              },
            }}
            columns={[
              {
                title: 'Tipo',
                dataIndex: 'tipo',
                width: 100,
                render: (t: Candidato['tipo']) => TIPO_PAREJA_NOMBRE[t],
              },
              { title: 'Fecha', dataIndex: 'fecha', width: 110, render: (f: string) => fecha(f) },
              { title: 'Detalle', dataIndex: 'descripcion' },
              {
                title: 'Importe',
                dataIndex: 'importe',
                align: 'right',
                width: 140,
                render: (n: number) => <Importe n={n} />,
              },
            ]}
            locale={{ emptyText: 'No hay cobros ni gastos libres con el mismo signo en 30 días.' }}
          />
          <Typography.Text type={diferencia === 0 ? 'success' : 'secondary'}>
            {diferencia === 0 && elegidos.length > 0
              ? 'Suma exacta.'
              : `Falta conciliar ${importe(diferencia / 100)}.`}
          </Typography.Text>
        </Flex>
      )}
    </Modal>
  );
}

function ExplicarModal({
  movimiento,
  onClose,
}: {
  movimiento: MovimientoBanco | null;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const explicar = useExplicar();
  const [form] = Form.useForm<{ concepto: ConceptoMovimiento; nota?: string }>();
  return (
    <Modal
      title="Explicar el movimiento"
      open={movimiento !== null}
      onCancel={onClose}
      destroyOnHidden
      okText="Guardar"
      okButtonProps={{ loading: explicar.isPending }}
      onOk={() => {
        form.submit();
      }}
    >
      <Form
        form={form}
        name="explicar-movimiento"
        layout="vertical"
        preserve={false}
        initialValues={{
          concepto: (movimiento?.importe ?? 0) > 0 ? 'cobro_sin_registrar' : 'comision',
        }}
        onFinish={(v) => {
          if (!movimiento) return;
          explicar
            .mutateAsync({ id: movimiento.id, concepto: v.concepto, nota: v.nota || undefined })
            .then(() => {
              void message.success('Movimiento explicado');
              onClose();
            })
            .catch((e: unknown) => void message.error((e as Error).message));
        }}
      >
        {movimiento && (
          <Typography.Paragraph>
            {fecha(movimiento.fecha)} · {movimiento.descripcion} ·{' '}
            <Importe n={movimiento.importe} />
          </Typography.Paragraph>
        )}
        <Form.Item name="concepto" label="Qué es" rules={[{ required: true }]}>
          <Select
            options={CONCEPTOS_MOVIMIENTO.map((c) => ({
              value: c,
              label: CONCEPTO_MOVIMIENTO_NOMBRE[c],
            }))}
          />
        </Form.Item>
        <Form.Item name="nota" label="Nota">
          <Input.TextArea maxLength={300} autoSize={{ minRows: 2 }} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function GastoModal({
  movimiento,
  onClose,
}: {
  movimiento: MovimientoBanco | null;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const crear = useGastoDesdeMovimiento();
  const [form] = Form.useForm<{
    proveedor: string;
    descripcion: string;
    categoria: CategoriaGasto;
  }>();
  return (
    <Modal
      title="Crear un gasto con este débito"
      open={movimiento !== null}
      onCancel={onClose}
      destroyOnHidden
      okText="Crear y conciliar"
      okButtonProps={{ loading: crear.isPending }}
      onOk={() => {
        form.submit();
      }}
    >
      <Form
        form={form}
        name="gasto-desde-movimiento"
        layout="vertical"
        preserve={false}
        key={movimiento?.id}
        initialValues={
          movimiento?.gastoSugerido
            ? {
                proveedor: movimiento.gastoSugerido.proveedor,
                descripcion: movimiento.gastoSugerido.descripcion,
                categoria: movimiento.gastoSugerido.categoria as CategoriaGasto,
              }
            : { descripcion: movimiento?.descripcion, categoria: 'servicios' }
        }
        onFinish={(v) => {
          if (!movimiento) return;
          crear
            .mutateAsync({ id: movimiento.id, ...v })
            .then(() => {
              void message.success('Gasto creado y conciliado');
              onClose();
            })
            .catch((e: unknown) => void message.error((e as Error).message));
        }}
      >
        {movimiento && (
          <Typography.Paragraph type="secondary">
            Queda aprobado, pagado por la empresa, por {importe(-movimiento.importe)} el{' '}
            {fecha(movimiento.fecha)}.
          </Typography.Paragraph>
        )}
        <Form.Item name="proveedor" label="Proveedor" rules={[{ required: true, min: 2 }]}>
          <Input maxLength={120} placeholder="Por ejemplo, el banco" />
        </Form.Item>
        <Form.Item name="descripcion" label="Descripción" rules={[{ required: true, min: 2 }]}>
          <Input maxLength={300} />
        </Form.Item>
        <Form.Item name="categoria" label="Categoría" rules={[{ required: true }]}>
          <Select
            options={CATEGORIAS_GASTO.map((c) => ({ value: c, label: CATEGORIA_GASTO_NOMBRE[c] }))}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function ManualModal({
  open,
  cuentaId,
  onClose,
}: {
  open: boolean;
  cuentaId: string;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const guardar = useMovimientoManual();
  const [form] = Form.useForm<{
    fecha: Dayjs;
    descripcion: string;
    referencia?: string;
    sentido: 'entra' | 'sale';
    monto: number;
  }>();
  return (
    <Modal
      title="Movimiento a mano"
      open={open}
      onCancel={onClose}
      destroyOnHidden
      okText="Guardar"
      okButtonProps={{ loading: guardar.isPending }}
      onOk={() => {
        form.submit();
      }}
    >
      <Form
        form={form}
        name="movimiento-manual"
        layout="vertical"
        preserve={false}
        initialValues={{ fecha: dayjs(hoy()), sentido: 'sale' }}
        onFinish={(v) => {
          guardar
            .mutateAsync({
              cuentaId,
              fecha: v.fecha.format('YYYY-MM-DD'),
              descripcion: v.descripcion,
              referencia: v.referencia || undefined,
              importe: v.sentido === 'sale' ? -v.monto : v.monto,
            })
            .then(() => {
              void message.success('Movimiento cargado');
              onClose();
            })
            .catch((e: unknown) => void message.error((e as Error).message));
        }}
      >
        <Form.Item name="sentido" label="Sentido">
          <Segmented
            options={[
              { value: 'entra', label: 'Entra' },
              { value: 'sale', label: 'Sale' },
            ]}
          />
        </Form.Item>
        <Form.Item name="fecha" label="Fecha" rules={[{ required: true }]}>
          <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="descripcion" label="Descripción" rules={[{ required: true, min: 2 }]}>
          <Input maxLength={200} />
        </Form.Item>
        <Form.Item name="referencia" label="Referencia">
          <Input maxLength={80} />
        </Form.Item>
        <Form.Item name="monto" label="Monto" rules={[{ required: true }]}>
          <InputNumber min={0.01} step={100} precision={2} prefix="$" style={{ width: '100%' }} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

// --- Bancos y cajas ----------------------------------------------------------------------------

interface FormCuenta {
  nombre: string;
  tipo: TipoCuenta;
  banco?: string;
  numero?: string;
  moneda: 'ARS' | 'USD';
  saldoInicial: number;
  fechaSaldo: Dayjs;
  activa: boolean;
}

function Cuentas({ editable }: { editable: boolean }) {
  const cuentas = useCuentasFondos();
  const [editando, setEditando] = useState<CuentaFondos | 'nueva' | null>(null);
  const columnas: TableColumnsType<CuentaFondos> = [
    {
      title: 'Cuenta',
      render: (_, c) => (
        <Flex vertical>
          <Typography.Text strong>{c.nombre}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {[TIPO_CUENTA_NOMBRE[c.tipo], c.banco, c.numero].filter(Boolean).join(' · ')}
          </Typography.Text>
        </Flex>
      ),
    },
    { title: 'Moneda', dataIndex: 'moneda', width: 90 },
    {
      title: 'Saldo',
      dataIndex: 'saldo',
      align: 'right',
      render: (n: number) => <Importe n={n} />,
    },
    { title: 'Pendientes', dataIndex: 'pendientes', align: 'right', width: 110 },
    {
      title: 'Último movimiento',
      dataIndex: 'ultimoMovimiento',
      width: 150,
      render: (f: string | null) => fecha(f),
    },
    {
      title: 'Estado',
      dataIndex: 'activa',
      width: 100,
      render: (a: boolean) => (a ? <Tag color="success">Activa</Tag> : <Tag>Inactiva</Tag>),
    },
    ...(editable
      ? [
          {
            title: '',
            key: 'editar',
            width: 90,
            render: (_: unknown, c: CuentaFondos) => (
              <Button
                size="small"
                type="text"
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
        <Flex justify="end">
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setEditando('nueva');
            }}
          >
            Nueva cuenta
          </Button>
        </Flex>
      )}
      <Card styles={{ body: { padding: 0 } }}>
        <Table<CuentaFondos>
          rowKey="id"
          loading={cuentas.isPending}
          columns={columnas}
          dataSource={cuentas.data ?? []}
          pagination={false}
          scroll={{ x: 760 }}
          locale={{ emptyText: 'Cargá tus bancos y cajas con el saldo de arranque.' }}
        />
      </Card>
      <CuentaModal
        cuenta={editando}
        onClose={() => {
          setEditando(null);
        }}
      />
    </Flex>
  );
}

function CuentaModal({
  cuenta,
  onClose,
}: {
  cuenta: CuentaFondos | 'nueva' | null;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const guardar = useGuardarCuenta();
  const [form] = Form.useForm<FormCuenta>();
  const actual = cuenta && cuenta !== 'nueva' ? cuenta : null;
  return (
    <Modal
      title={actual ? 'Editar cuenta' : 'Nueva cuenta'}
      open={cuenta !== null}
      onCancel={onClose}
      destroyOnHidden
      okText="Guardar"
      okButtonProps={{ loading: guardar.isPending }}
      onOk={() => {
        form.submit();
      }}
    >
      <Form
        form={form}
        name="cuenta-fondos"
        layout="vertical"
        preserve={false}
        initialValues={
          actual
            ? {
                ...actual,
                banco: actual.banco ?? undefined,
                numero: actual.numero ?? undefined,
                fechaSaldo: dayjs(actual.fechaSaldo),
              }
            : {
                tipo: 'banco',
                moneda: 'ARS',
                saldoInicial: 0,
                fechaSaldo: dayjs(hoy()),
                activa: true,
              }
        }
        onFinish={(v) => {
          guardar
            .mutateAsync({
              id: actual?.id,
              nombre: v.nombre,
              tipo: v.tipo,
              banco: v.banco || undefined,
              numero: v.numero || undefined,
              moneda: v.moneda,
              saldoInicial: v.saldoInicial,
              fechaSaldo: v.fechaSaldo.format('YYYY-MM-DD'),
              activa: v.activa,
            })
            .then(() => {
              void message.success('Cuenta guardada');
              onClose();
            })
            .catch((e: unknown) => void message.error((e as Error).message));
        }}
      >
        <Form.Item name="nombre" label="Nombre" rules={[{ required: true, min: 2 }]}>
          <Input maxLength={80} placeholder="Por ejemplo, Banco Nación · Cuenta corriente" />
        </Form.Item>
        <Flex gap="middle">
          <Form.Item name="tipo" label="Tipo" style={{ flex: 1 }}>
            <Select
              options={TIPOS_CUENTA.map((t) => ({ value: t, label: TIPO_CUENTA_NOMBRE[t] }))}
            />
          </Form.Item>
          <Form.Item name="moneda" label="Moneda" style={{ flex: 1 }}>
            <Select
              options={[
                { value: 'ARS', label: 'Pesos' },
                { value: 'USD', label: 'Dólares' },
              ]}
            />
          </Form.Item>
        </Flex>
        <Flex gap="middle">
          <Form.Item name="banco" label="Banco" style={{ flex: 1 }}>
            <Input maxLength={80} />
          </Form.Item>
          <Form.Item name="numero" label="Número o CBU" style={{ flex: 1 }}>
            <Input maxLength={40} />
          </Form.Item>
        </Flex>
        <Flex gap="middle">
          <Form.Item name="saldoInicial" label="Saldo de arranque" style={{ flex: 1 }}>
            <InputNumber step={1000} precision={2} prefix="$" style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="fechaSaldo"
            label="Al día"
            rules={[{ required: true }]}
            style={{ flex: 1 }}
          >
            <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
          </Form.Item>
        </Flex>
        <Form.Item name="activa" label="Activa" valuePropName="checked">
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
}

// --- Flujo de fondos ---------------------------------------------------------------------------

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const nombreMes = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1] ?? ''} ${m.slice(0, 4)}`;

function Flujo() {
  const flujo = useFlujo();
  const f = flujo.data;
  const minimo = f ? Math.min(...f.semanas.map((s) => s.saldo)) : undefined;
  const enRojo = minimo !== undefined && minimo < 0;
  return (
    <Flex vertical gap="middle">
      <Flex gap="middle" wrap>
        <Card size="small" style={{ flex: '1 1 180px' }}>
          <Statistic title="Saldo en pesos" value={pesos(f?.saldo)} loading={flujo.isPending} />
        </Card>
        <Card size="small" style={{ flex: '1 1 180px' }}>
          <Statistic
            title="Por cobrar vencido"
            value={pesos(f?.vencido)}
            loading={flujo.isPending}
          />
        </Card>
        <Card size="small" style={{ flex: '1 1 180px' }}>
          <Statistic
            title="Saldo más bajo en 8 semanas"
            value={pesos(minimo)}
            loading={flujo.isPending}
            styles={{ content: enRojo ? { color: 'var(--ant-color-error)' } : {} }}
          />
        </Card>
      </Flex>
      {enRojo && (
        <Alert
          type="warning"
          showIcon
          title="La proyección queda en negativo"
          description="Con lo que hay por cobrar y por pagar, alguna semana no alcanza el saldo."
        />
      )}
      <Card title="Próximas 8 semanas" size="small" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="desde"
          size="small"
          loading={flujo.isPending}
          dataSource={f?.semanas ?? []}
          pagination={false}
          scroll={{ x: 560 }}
          columns={[
            { title: 'Semana', render: (_, s) => `${fecha(s.desde)} al ${fecha(s.hasta)}` },
            {
              title: 'Cobros esperados',
              dataIndex: 'cobros',
              align: 'right',
              render: (n: number) => pesos(n),
            },
            { title: 'Pagos', dataIndex: 'pagos', align: 'right', render: (n: number) => pesos(n) },
            {
              title: 'Saldo proyectado',
              dataIndex: 'saldo',
              align: 'right',
              render: (n: number) => (
                <Typography.Text {...(n < 0 ? { type: 'danger' as const } : {})}>
                  {pesos(n)}
                </Typography.Text>
              ),
            },
          ]}
        />
        <Typography.Paragraph type="secondary" style={{ margin: 12, fontSize: 12 }}>
          Cobros: facturas pendientes según su vencimiento (lo vencido cae en la primera semana).
          Pagos: reintegros pendientes. Las compras llegan con su módulo.
        </Typography.Paragraph>
      </Card>
      <Card title="Lo que entró y salió" size="small" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="mes"
          size="small"
          loading={flujo.isPending}
          dataSource={f?.meses ?? []}
          pagination={false}
          locale={{ emptyText: 'Sin movimientos en los últimos seis meses.' }}
          columns={[
            { title: 'Mes', dataIndex: 'mes', render: (m: string) => nombreMes(m) },
            {
              title: 'Ingresos',
              dataIndex: 'ingresos',
              align: 'right',
              render: (n: number) => pesos(n),
            },
            {
              title: 'Egresos',
              dataIndex: 'egresos',
              align: 'right',
              render: (n: number) => pesos(n),
            },
            {
              title: 'Neto',
              align: 'right',
              render: (_, m) => <Importe n={m.ingresos - m.egresos} />,
            },
          ]}
        />
      </Card>
    </Flex>
  );
}
