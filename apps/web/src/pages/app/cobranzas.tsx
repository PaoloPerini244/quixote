import {
  ETAPA_NOMBRE,
  MEDIOS_COBRO,
  MEDIO_COBRO_NOMBRE,
  TRAMOS_DEUDA,
  TRAMO_NOMBRE,
  aDolares,
  aPesos,
  numeroRecibo,
  type Cobro,
  type ComprobanteConSaldo,
  type DeudaCliente,
  type MedioCobro,
  type Moneda,
  type MovimientoCuenta,
  type Sesion,
} from '@quixote/shared';
import { PlusOutlined } from '@ant-design/icons';
import {
  App,
  Button,
  Card,
  DatePicker,
  Drawer,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Segmented,
  Select,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
  type TableColumnsType,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useOutletContext } from 'react-router';
import {
  useAnularCobro,
  useCobros,
  useCuentaCorriente,
  useRecordatorio,
  useRegistrarCobro,
  useResumenCobranzas,
} from '../../api/cobranzas.ts';
import { useClientes } from '../../api/negocio.ts';
import { Encabezado } from '../../components/encabezado.tsx';
import { Handoff } from '../../craft/index.tsx';
import { fecha, hoy, pesos } from '../../formato.ts';
import { dinero, tituloComprobante } from './facturacion.tsx';

/** Los pesos sin centavos, como en el resto de la pantalla; los dólares, con centavos. */
const monto = (n: number, moneda: Moneda) => (moneda === 'ARS' ? pesos(n) : dinero(n, moneda));
const redondear = (n: number) => Math.round(n * 100) / 100;

function Atraso({ dias }: { dias: number }) {
  if (dias < 0) return <Tag>Vence en {-dias} días</Tag>;
  if (dias === 0) return <Tag color="warning">Vence hoy</Tag>;
  return <Tag color={dias > 30 ? 'error' : 'warning'}>{dias} días de atraso</Tag>;
}

interface FormCobro {
  clienteId: string;
  fecha: Dayjs;
  medio: MedioCobro;
  referencia?: string;
  moneda: Moneda;
  tipoCambio?: number | null;
  importe: number;
  retenciones?: number;
}

/** Registrar un cobro: importe, retenciones e imputación a las facturas con saldo del cliente. */
function CobroModal({
  open,
  clienteInicial,
  onClose,
}: {
  open: boolean;
  clienteInicial: string | null;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const [form] = Form.useForm<FormCobro>();
  const clientes = useClientes();
  // Antes del primer render del formulario los campos vienen sin valor.
  const clienteId = (Form.useWatch('clienteId', form) as string | undefined) ?? null;
  const importe = Form.useWatch<number | undefined>('importe', form) ?? 0;
  const retenciones = Form.useWatch<number | undefined>('retenciones', form) ?? 0;
  const cuenta = useCuentaCorriente(open ? clienteId : null);
  const registrar = useRegistrarCobro();
  const [imputar, setImputar] = useState<Record<string, number>>({});
  const moneda = (Form.useWatch('moneda', form) as Moneda | undefined) ?? 'ARS';
  const tipoCambio = Form.useWatch<number | null | undefined>('tipoCambio', form) ?? 0;
  const conSaldo = cuenta.data?.pendientes ?? [];
  const debeDolares = conSaldo.some((p) => p.moneda === 'USD');
  // En dólares se pagan facturas en dólares; en pesos, también esas si está el tipo de cambio.
  const pendientes = conSaldo.filter(
    (p) => p.moneda === moneda || (p.moneda === 'USD' && tipoCambio >= 1),
  );
  const convierte = (p: ComprobanteConSaldo) => p.moneda !== moneda;
  /** El saldo de la factura en la moneda en que pagó el cliente. */
  const saldoEnCobro = (p: ComprobanteConSaldo) =>
    convierte(p) ? aPesos(p.saldo, tipoCambio) : p.saldo;
  const simbolo = moneda === 'USD' ? 'US$' : '$';
  const imputado = redondear(Object.values(imputar).reduce((s, n) => s + n, 0));
  const total = redondear(importe + retenciones);

  /** Reparte lo cobrado de la factura más vieja a la más nueva. */
  const repartir = () => {
    let resto = total;
    const nuevo: Record<string, number> = {};
    for (const p of pendientes) {
      const n = redondear(Math.min(resto, saldoEnCobro(p)));
      if (n > 0) nuevo[p.id] = n;
      resto = redondear(resto - n);
    }
    setImputar(nuevo);
  };

  return (
    <Modal
      open={open}
      title="Registrar cobro"
      okText="Registrar"
      cancelText="Cancelar"
      width={720}
      confirmLoading={registrar.isPending}
      destroyOnHidden
      afterClose={() => {
        setImputar({});
      }}
      onCancel={onClose}
      onOk={() => {
        form.submit();
      }}
    >
      <Form<FormCobro>
        name="cobro"
        form={form}
        layout="vertical"
        preserve={false}
        initialValues={{
          clienteId: clienteInicial ?? undefined,
          fecha: dayjs(hoy()),
          medio: 'transferencia',
          moneda: 'ARS',
          retenciones: 0,
        }}
        onValuesChange={(cambio: Partial<FormCobro>) => {
          if ('clienteId' in cambio || 'moneda' in cambio || 'tipoCambio' in cambio) setImputar({});
        }}
        onFinish={(v) => {
          registrar.mutate(
            {
              clienteId: v.clienteId,
              fecha: v.fecha.format('YYYY-MM-DD'),
              medio: v.medio,
              referencia: v.referencia,
              moneda: v.moneda,
              tipoCambio: v.moneda === 'ARS' ? (v.tipoCambio ?? null) : null,
              importe: v.importe,
              retenciones: v.retenciones ?? 0,
              imputaciones: Object.entries(imputar)
                .filter(([, n]) => n > 0)
                .map(([comprobanteId, n]) => ({ comprobanteId, importe: n })),
            },
            {
              onSuccess: () => {
                void message.success('Cobro registrado');
                onClose();
              },
              onError: (e) => {
                void message.error(e.message);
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
        <Flex gap="middle" wrap>
          <Form.Item name="fecha" label="Fecha" rules={[{ required: true }]} style={{ flex: 1 }}>
            <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="medio" label="Medio" style={{ flex: 1, minWidth: 160 }}>
            <Select
              options={MEDIOS_COBRO.map((m) => ({ value: m, label: MEDIO_COBRO_NOMBRE[m] }))}
            />
          </Form.Item>
          <Form.Item name="referencia" label="Referencia" style={{ flex: 1, minWidth: 160 }}>
            <Input maxLength={120} placeholder="N.º de operación o cheque" />
          </Form.Item>
        </Flex>
        <Flex gap="middle" wrap>
          <Form.Item name="moneda" label="¿En qué moneda pagó?" style={{ flex: 1, minWidth: 160 }}>
            <Segmented
              block
              options={[
                { value: 'ARS', label: 'Pesos' },
                { value: 'USD', label: 'Dólares' },
              ]}
            />
          </Form.Item>
          {debeDolares && moneda === 'ARS' && (
            <Form.Item
              name="tipoCambio"
              label="Tipo de cambio"
              extra="Pesos por dólar, para pagar facturas en dólares."
              style={{ flex: 1, minWidth: 160 }}
            >
              <InputNumber
                min={1}
                max={1_000_000}
                precision={4}
                prefix="$"
                style={{ width: '100%' }}
              />
            </Form.Item>
          )}
        </Flex>
        <Flex gap="middle" wrap>
          <Form.Item
            name="importe"
            label="Importe recibido"
            rules={[{ required: true }]}
            style={{ flex: 1 }}
          >
            <InputNumber min={0} precision={2} prefix="$" style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="retenciones" label="Retenciones" style={{ flex: 1 }}>
            <InputNumber min={0} precision={2} prefix="$" style={{ width: '100%' }} />
          </Form.Item>
        </Flex>
      </Form>
      {clienteId && (
        <Table<ComprobanteConSaldo>
          rowKey="id"
          size="small"
          pagination={false}
          loading={cuenta.isPending}
          dataSource={pendientes}
          locale={{ emptyText: 'El cliente no tiene facturas con saldo: queda a cuenta' }}
          title={() => (
            <Flex justify="space-between" align="center" gap="small" wrap>
              <span>
                Imputado {monto(imputado, moneda)} de {monto(total, moneda)}
                {imputado < total && total > 0 && ` · a cuenta ${monto(total - imputado, moneda)}`}
              </span>
              <Button size="small" disabled={total <= 0} onClick={repartir}>
                Imputar a las más viejas
              </Button>
            </Flex>
          )}
          columns={[
            { title: 'Comprobante', key: 'c', render: (_: unknown, c) => tituloComprobante(c) },
            { title: 'Vence', dataIndex: 'vencimiento', render: fecha, responsive: ['md'] },
            {
              title: 'Saldo',
              dataIndex: 'saldo',
              align: 'right',
              render: (s: number, c) => dinero(s, c.moneda),
            },
            {
              title: 'Imputar',
              key: 'imputar',
              width: 180,
              render: (_: unknown, c) => (
                <Flex vertical gap={2}>
                  <InputNumber
                    aria-label={`Imputar a ${tituloComprobante(c)}`}
                    min={0}
                    max={saldoEnCobro(c)}
                    prefix={simbolo}
                    precision={2}
                    value={imputar[c.id] ?? null}
                    style={{ width: '100%' }}
                    onChange={(n) => {
                      setImputar((prev) => ({ ...prev, [c.id]: n ?? 0 }));
                    }}
                  />
                  {convierte(c) && (
                    <Typography.Text type="secondary">
                      Salda {dinero(aDolares(imputar[c.id] ?? 0, tipoCambio), 'USD')}
                    </Typography.Text>
                  )}
                </Flex>
              ),
            },
          ]}
        />
      )}
    </Modal>
  );
}

/** Debe, haber y saldo corrido, en una sola moneda. */
function Movimientos({
  titulo,
  moneda,
  movimientos,
  loading,
}: {
  titulo: string;
  moneda: Moneda;
  movimientos: MovimientoCuenta[];
  loading: boolean;
}) {
  const importe = (n: number) => (n ? monto(n, moneda) : '');
  return (
    <Table<MovimientoCuenta>
      rowKey="id"
      size="small"
      pagination={false}
      loading={loading}
      dataSource={movimientos}
      title={() => titulo}
      columns={[
        { title: 'Fecha', dataIndex: 'fecha', render: fecha, width: 110 },
        { title: 'Concepto', dataIndex: 'descripcion' },
        { title: 'Debe', dataIndex: 'debe', align: 'right', render: importe },
        { title: 'Haber', dataIndex: 'haber', align: 'right', render: importe },
        {
          title: 'Saldo',
          dataIndex: 'saldo',
          align: 'right',
          render: (n: number) => monto(n, moneda),
        },
      ]}
    />
  );
}

/** Cuenta corriente: movimientos con saldo acumulado y facturas pendientes con recordatorio. */
function CuentaCorrienteDrawer({
  clienteId,
  editable,
  onClose,
  onCobrar,
}: {
  clienteId: string | null;
  editable: boolean;
  onClose: () => void;
  onCobrar: () => void;
}) {
  const { message } = App.useApp();
  const cuenta = useCuentaCorriente(clienteId);
  const recordatorio = useRecordatorio();
  const c = cuenta.data;

  return (
    <Drawer
      open={clienteId !== null}
      onClose={onClose}
      size="large"
      title={c ? `Cuenta corriente · ${c.cliente.nombre}` : 'Cuenta corriente'}
      extra={
        editable && (
          <Button type="primary" onClick={onCobrar}>
            Registrar cobro
          </Button>
        )
      }
    >
      <Flex vertical gap="large">
        <Flex gap="large" wrap>
          <Statistic title="Saldo a cobrar" value={pesos(c?.saldo ?? 0)} loading={!c} />
          {c && c.saldoUsd > 0 && (
            <Statistic title="Saldo en dólares" value={dinero(c.saldoUsd, 'USD')} />
          )}
          <Statistic title="A cuenta" value={pesos(c?.aCuenta ?? 0)} loading={!c} />
          {c && c.aCuentaUsd > 0 && (
            <Statistic title="A cuenta en dólares" value={dinero(c.aCuentaUsd, 'USD')} />
          )}
        </Flex>
        <Table<ComprobanteConSaldo>
          rowKey="id"
          size="small"
          pagination={false}
          loading={cuenta.isPending}
          dataSource={c?.pendientes ?? []}
          title={() => 'Facturas con saldo'}
          locale={{ emptyText: 'No debe nada' }}
          columns={[
            { title: 'Comprobante', key: 'c', render: (_: unknown, p) => tituloComprobante(p) },
            {
              title: 'Vencimiento',
              key: 'v',
              render: (_: unknown, p) => (
                <Flex vertical gap={2}>
                  <span>{fecha(p.vencimiento)}</span>
                  <Atraso dias={p.diasAtraso} />
                </Flex>
              ),
            },
            {
              title: 'Saldo',
              dataIndex: 'saldo',
              align: 'right',
              render: (s: number, p) => dinero(s, p.moneda),
            },
            {
              title: 'Recordatorios',
              key: 'r',
              responsive: ['md'],
              render: (_: unknown, p) =>
                p.recordatorios.length
                  ? p.recordatorios.map((r) => <Tag key={r.etapa}>{ETAPA_NOMBRE[r.etapa]}</Tag>)
                  : '—',
            },
            ...(editable
              ? [
                  {
                    title: '',
                    key: 'acciones',
                    render: (_: unknown, p: ComprobanteConSaldo) => (
                      <Button
                        size="small"
                        loading={recordatorio.isPending && recordatorio.variables === p.id}
                        onClick={() => {
                          recordatorio.mutate(p.id, {
                            onSuccess: (r) => {
                              void message.success(`Recordatorio enviado a ${r.enviadoA}`);
                            },
                            onError: (e) => {
                              void message.info(e.message);
                            },
                          });
                        }}
                      >
                        Recordar
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
        <Movimientos
          titulo="Movimientos"
          moneda="ARS"
          movimientos={c?.movimientos ?? []}
          loading={cuenta.isPending}
        />
        {c && c.movimientosUsd.length > 0 && (
          <Movimientos
            titulo="Movimientos en dólares"
            moneda="USD"
            movimientos={c.movimientosUsd}
            loading={false}
          />
        )}
      </Flex>
    </Drawer>
  );
}

export function Cobranzas() {
  const sesion = useOutletContext<Sesion>();
  const { message } = App.useApp();
  const editable = sesion.permisos.cobranzas === 'editar';
  const resumen = useResumenCobranzas();
  const cobros = useCobros();
  const anular = useAnularCobro();
  const [cliente, setCliente] = useState<string | null>(null);
  const [cobro, setCobro] = useState<{ clienteId: string | null } | null>(null);
  const r = resumen.data;

  const deuda: TableColumnsType<DeudaCliente> = [
    {
      title: 'Cliente',
      key: 'cliente',
      render: (_: unknown, d) => (
        <Typography.Link
          onClick={() => {
            setCliente(d.cliente.id);
          }}
        >
          {d.cliente.nombre}
        </Typography.Link>
      ),
    },
    {
      title: 'Saldo',
      key: 'saldo',
      align: 'right',
      render: (_: unknown, d) => (
        <Flex vertical>
          <span>{pesos(d.saldo)}</span>
          {d.saldoUsd > 0 && <span>{dinero(d.saldoUsd, 'USD')}</span>}
        </Flex>
      ),
    },
    {
      title: 'Vencido',
      dataIndex: 'vencido',
      align: 'right',
      render: (n: number) =>
        n > 0 ? <Typography.Text type="danger">{pesos(n)}</Typography.Text> : '—',
    },
    ...TRAMOS_DEUDA.filter((t) => t !== 'a_vencer').map((t) => ({
      title: TRAMO_NOMBRE[t],
      key: t,
      align: 'right' as const,
      responsive: ['lg' as const],
      render: (_: unknown, d: DeudaCliente) => (d.tramos[t] ? pesos(d.tramos[t]) : '—'),
    })),
    {
      title: 'A cuenta',
      key: 'aCuenta',
      align: 'right',
      responsive: ['md'],
      render: (_: unknown, d) => (
        <Flex vertical>
          {(d.aCuenta > 0 || d.aCuentaUsd === 0) && (
            <span>{d.aCuenta ? pesos(d.aCuenta) : '—'}</span>
          )}
          {d.aCuentaUsd > 0 && <span>{dinero(d.aCuentaUsd, 'USD')}</span>}
        </Flex>
      ),
    },
  ];

  const recibos: TableColumnsType<Cobro> = [
    { title: 'Recibo', dataIndex: 'numero', render: numeroRecibo },
    { title: 'Cliente', dataIndex: ['cliente', 'nombre'] },
    { title: 'Fecha', dataIndex: 'fecha', render: fecha, responsive: ['md'] },
    {
      title: 'Medio',
      dataIndex: 'medio',
      responsive: ['lg'],
      render: (m: MedioCobro) => MEDIO_COBRO_NOMBRE[m],
    },
    {
      title: 'Imputado a',
      key: 'imp',
      responsive: ['lg'],
      render: (_: unknown, c) =>
        c.imputaciones.length ? c.imputaciones.map((i) => i.comprobante).join(', ') : 'A cuenta',
    },
    {
      title: 'Total',
      key: 'total',
      align: 'right',
      render: (_: unknown, c) =>
        c.anulado ? (
          <Tag>Anulado</Tag>
        ) : (
          <Flex vertical>
            <span>{monto(redondear(c.importe + c.retenciones), c.moneda)}</span>
            {c.tipoCambio && (
              <Typography.Text type="secondary">
                Dólar a {dinero(c.tipoCambio, 'ARS')}
              </Typography.Text>
            )}
          </Flex>
        ),
    },
    ...(editable
      ? [
          {
            title: '',
            key: 'acciones',
            render: (_: unknown, c: Cobro) =>
              !c.anulado && (
                <Popconfirm
                  title="¿Anular el recibo?"
                  description="Las facturas que pagaba vuelven a deber."
                  okText="Anular"
                  cancelText="Cancelar"
                  onConfirm={() => {
                    anular.mutate(c.id, {
                      onSuccess: () => void message.success('Recibo anulado'),
                      onError: (e) => void message.error(e.message),
                    });
                  }}
                >
                  <Button size="small" danger>
                    Anular
                  </Button>
                </Popconfirm>
              ),
          },
        ]
      : []),
  ];

  return (
    <Flex vertical gap="large">
      <Encabezado
        titulo="Cobranzas"
        bajada="Que lo facturado se convierta en plata: deuda por cliente, recibos y recordatorios."
        extra={
          editable && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setCobro({ clienteId: null });
              }}
            >
              Registrar cobro
            </Button>
          )
        }
      />
      <Flex gap="middle" wrap>
        {[
          { titulo: 'Saldo a cobrar', valor: pesos(r?.saldo ?? 0) },
          ...(r && r.saldoUsd > 0
            ? [{ titulo: 'Saldo en dólares', valor: dinero(r.saldoUsd, 'USD') }]
            : []),
          { titulo: 'Vencido', valor: pesos(r?.vencido ?? 0) },
          {
            titulo: 'Deuda vencida sobre facturado',
            valor:
              r && r.facturado > 0
                ? `${String(Math.round((r.vencido / r.facturado) * 100))} %`
                : '—',
          },
          {
            titulo: 'Días promedio de cobro',
            valor: r?.diasPromedioCobro == null ? '—' : String(r.diasPromedioCobro),
          },
        ].map((s) => (
          <Card key={s.titulo} size="small" style={{ flex: '1 1 180px' }}>
            <Statistic title={s.titulo} value={s.valor} loading={resumen.isPending} />
          </Card>
        ))}
      </Flex>
      <Tabs
        items={[
          {
            key: 'deuda',
            label: 'Deuda por cliente',
            children: (
              <Card styles={{ body: { padding: 0 } }}>
                <Handoff loading={resumen.isPending} skeleton={<Table loading columns={deuda} />}>
                  <Table<DeudaCliente>
                    rowKey={(d) => d.cliente.id}
                    columns={deuda}
                    dataSource={r?.clientes ?? []}
                    pagination={false}
                    locale={{ emptyText: 'Nadie te debe nada' }}
                  />
                </Handoff>
              </Card>
            ),
          },
          {
            key: 'recibos',
            label: 'Recibos',
            children: (
              <Card styles={{ body: { padding: 0 } }}>
                <Table<Cobro>
                  rowKey="id"
                  loading={cobros.isPending}
                  columns={recibos}
                  dataSource={cobros.data ?? []}
                  pagination={{ pageSize: 20, hideOnSinglePage: true }}
                  locale={{ emptyText: 'Todavía no hay recibos' }}
                />
              </Card>
            ),
          },
        ]}
      />
      <CuentaCorrienteDrawer
        clienteId={cliente}
        editable={editable}
        onClose={() => {
          setCliente(null);
        }}
        onCobrar={() => {
          setCobro({ clienteId: cliente });
        }}
      />
      <CobroModal
        open={cobro !== null}
        clienteInicial={cobro?.clienteId ?? null}
        onClose={() => {
          setCobro(null);
        }}
      />
    </Flex>
  );
}
