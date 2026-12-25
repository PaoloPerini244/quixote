import { LEYENDA_DEMO, TIPO_COMPROBANTE_NOMBRE, type Sesion } from '@quixote/shared';
import { ArrowLeftOutlined, FilePdfOutlined, MailOutlined } from '@ant-design/icons';
import {
  Alert,
  App,
  Button,
  Card,
  Descriptions,
  Flex,
  Popconfirm,
  Result,
  Skeleton,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router';
import {
  useBorrarComprobante,
  useComprobante,
  useEmitir,
  useEnviar,
} from '../../api/facturacion.ts';
import { ApiError } from '../../api/http.ts';
import { Encabezado } from '../../components/encabezado.tsx';
import { fecha } from '../../formato.ts';
import { ComprobanteModal, dinero, tituloComprobante } from './facturacion.tsx';

const cuit = (v: string | null | undefined) =>
  v ? `${v.slice(0, 2)}-${v.slice(2, 10)}-${v.slice(10)}` : 'Sin CUIT';

/** Detalle de un comprobante: borrador editable, o emitido con PDF, envío y notas. */
export function Comprobante() {
  const { id = '' } = useParams();
  const sesion = useOutletContext<Sesion>();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const comprobante = useComprobante(id);
  const emitir = useEmitir();
  const borrar = useBorrarComprobante();
  const enviar = useEnviar();
  const [editando, setEditando] = useState(false);
  const [nota, setNota] = useState<'nota_credito' | 'nota_debito' | null>(null);
  const editable = sesion.permisos.facturacion === 'editar';
  const avisar = (e: Error) => {
    void message.error(e.message);
  };

  if (comprobante.isPending) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (!comprobante.data) {
    const noExiste = comprobante.error instanceof ApiError && comprobante.error.status === 404;
    return (
      <Result
        status={noExiste ? '404' : 'error'}
        title={noExiste ? 'No existe el comprobante' : 'No se pudo cargar el comprobante'}
        extra={<Link to="/app/facturacion">Volver a Facturación</Link>}
      />
    );
  }
  const c = comprobante.data;
  const borrador = c.estado === 'borrador';

  const acciones = editable && borrador && (
    <>
      <Popconfirm
        title="¿Borrar el borrador?"
        description={
          c.horas + c.hitos > 0
            ? 'Las horas y los hitos vuelven a quedar para facturar.'
            : undefined
        }
        okText="Borrar"
        cancelText="Cancelar"
        onConfirm={() => {
          borrar.mutate(c.id, {
            onSuccess: () => {
              void message.success('Borrador borrado');
              void navigate('/app/facturacion');
            },
            onError: avisar,
          });
        }}
      >
        <Button danger loading={borrar.isPending}>
          Borrar
        </Button>
      </Popconfirm>
      <Button
        onClick={() => {
          setEditando(true);
        }}
      >
        Editar
      </Button>
      <Popconfirm
        title="¿Emitir el comprobante?"
        description="Toma el número siguiente del talonario y después no se puede cambiar."
        okText="Emitir"
        cancelText="Cancelar"
        onConfirm={() => {
          emitir.mutate(c.id, {
            onSuccess: (e) => {
              void message.success(`${tituloComprobante(e)} emitida`);
            },
            onError: avisar,
          });
        }}
      >
        <Button type="primary" loading={emitir.isPending}>
          Emitir
        </Button>
      </Popconfirm>
    </>
  );

  const accionesEmitido = !borrador && (
    <>
      <Button icon={<FilePdfOutlined />} href={`/api/comprobantes/${c.id}/pdf`} target="_blank">
        Ver PDF
      </Button>
      {editable && (
        <Button
          icon={<MailOutlined />}
          loading={enviar.isPending}
          onClick={() => {
            enviar.mutate(c.id, {
              onSuccess: ({ enviadoA }) => {
                void message.success(`Enviado a ${enviadoA}`);
              },
              onError: avisar,
            });
          }}
        >
          {c.enviadoEl ? 'Reenviar por mail' : 'Enviar por mail'}
        </Button>
      )}
      {editable && c.tipo === 'factura' && (
        <>
          <Button
            onClick={() => {
              setNota('nota_credito');
            }}
          >
            Nota de crédito
          </Button>
          <Button
            onClick={() => {
              setNota('nota_debito');
            }}
          >
            Nota de débito
          </Button>
        </>
      )}
    </>
  );

  return (
    <Flex vertical gap="large">
      <Link to="/app/facturacion">
        <ArrowLeftOutlined /> Facturación
      </Link>
      <Encabezado
        titulo={
          <Flex align="center" gap="small" wrap>
            {tituloComprobante(c)}
            {borrador ? (
              <Tag>Borrador</Tag>
            ) : c.enviadoEl ? (
              <Tag color="success">Enviado</Tag>
            ) : (
              <Tag color="processing">Emitido</Tag>
            )}
          </Flex>
        }
        bajada={c.cliente.nombre}
        extra={acciones || accionesEmitido}
      />
      <Alert type="info" showIcon title={LEYENDA_DEMO} />
      <Card>
        <Descriptions
          column={{ xs: 1, md: 2 }}
          items={[
            {
              key: 'emisor',
              label: 'Emisor',
              children: c.emisor
                ? `${c.emisor.nombre} · CUIT ${cuit(c.emisor.cuit)}`
                : 'Completá la empresa en Configuración',
            },
            {
              key: 'receptor',
              label: 'Cliente',
              children: c.receptor ? `${c.receptor.nombre} · CUIT ${cuit(c.receptor.cuit)}` : '—',
            },
            { key: 'fecha', label: 'Fecha', children: c.fecha ? fecha(c.fecha) : 'Al emitir' },
            { key: 'moneda', label: 'Moneda', children: c.moneda },
            ...(c.proyecto
              ? [
                  {
                    key: 'proyecto',
                    label: 'Proyecto',
                    children: (
                      <Link to={`/app/proyectos/${c.proyecto.id}`}>{c.proyecto.nombre}</Link>
                    ),
                  },
                ]
              : []),
            ...(c.asociado
              ? [
                  {
                    key: 'asociado',
                    label: 'Asociada a',
                    children: (
                      <Link to={`/app/facturacion/${c.asociado.id}`}>
                        {TIPO_COMPROBANTE_NOMBRE[c.asociado.tipo]} {c.asociado.letra}{' '}
                        {c.asociado.numero}
                      </Link>
                    ),
                  },
                ]
              : []),
            ...(c.enviadoA ? [{ key: 'enviado', label: 'Enviado a', children: c.enviadoA }] : []),
          ]}
        />
      </Card>
      <Card title="Ítems" styles={{ body: { padding: 0 } }}>
        <Table
          rowKey={(i) => `${i.descripcion}-${String(i.neto)}`}
          size="small"
          pagination={false}
          dataSource={c.items}
          columns={[
            { title: 'Descripción', dataIndex: 'descripcion' },
            { title: 'Cantidad', dataIndex: 'cantidad', align: 'right' },
            {
              title: 'Precio unitario',
              dataIndex: 'precioUnitario',
              align: 'right',
              render: (n: number) => dinero(n, c.moneda),
            },
            {
              title: 'IVA',
              dataIndex: 'alicuotaIva',
              align: 'right',
              responsive: ['md'],
              render: (a: number) => `${String(a)} %`,
            },
            {
              title: 'Neto',
              dataIndex: 'neto',
              align: 'right',
              render: (n: number) => dinero(n, c.moneda),
            },
          ]}
          summary={() => (
            <>
              {[
                ['Neto', c.neto],
                ['IVA', c.iva],
              ].map(([etiqueta, valor]) => (
                <Table.Summary.Row key={String(etiqueta)}>
                  <Table.Summary.Cell index={0} colSpan={4} align="right">
                    {etiqueta}
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    {dinero(Number(valor), c.moneda)}
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              ))}
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={4} align="right">
                  <Typography.Text strong>Total</Typography.Text>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={1} align="right">
                  <Typography.Text strong>{dinero(c.total, c.moneda)}</Typography.Text>
                </Table.Summary.Cell>
              </Table.Summary.Row>
            </>
          )}
        />
      </Card>
      {c.observaciones && (
        <Typography.Paragraph type="secondary">{c.observaciones}</Typography.Paragraph>
      )}
      {c.notas.length > 0 && (
        <Card title="Notas asociadas" styles={{ body: { padding: 0 } }}>
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={c.notas}
            columns={[
              {
                title: 'Nota',
                key: 'nota',
                render: (_: unknown, n: (typeof c.notas)[number]) => (
                  <Link to={`/app/facturacion/${n.id}`}>
                    {TIPO_COMPROBANTE_NOMBRE[n.tipo]}{' '}
                    {n.estado === 'borrador' ? '(borrador)' : n.numero}
                  </Link>
                ),
              },
              {
                title: 'Total',
                dataIndex: 'total',
                align: 'right',
                render: (t: number) => dinero(t, c.moneda),
              },
            ]}
          />
        </Card>
      )}
      <ComprobanteModal
        open={editando}
        inicial={{
          id: c.id,
          clienteId: c.cliente.id,
          talonarioId: c.talonarioId,
          moneda: c.moneda,
          observaciones: c.observaciones ?? undefined,
          items: c.items.map((i) => ({
            descripcion: i.descripcion,
            cantidad: i.cantidad,
            precioUnitario: i.precioUnitario,
            alicuotaIva: i.alicuotaIva,
          })),
          clienteFijo: c.proyecto !== null || c.asociado !== null,
        }}
        onClose={() => {
          setEditando(false);
        }}
      />
      <ComprobanteModal
        open={nota !== null}
        nota={nota ? { facturaId: c.id, tipo: nota } : undefined}
        onClose={(nueva) => {
          setNota(null);
          if (nueva) void navigate(`/app/facturacion/${nueva}`);
        }}
      />
    </Flex>
  );
}
