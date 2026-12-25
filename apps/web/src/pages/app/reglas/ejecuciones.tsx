import {
  EXECUTION_STATUS_LABELS,
  EXECUTION_STATUSES,
  RULE_OPERATOR_LABELS,
  type ExecutionStatus,
  type RuleOperator,
} from '@quixote/shared';
import {
  Alert,
  App,
  Button,
  Descriptions,
  Drawer,
  Flex,
  Select,
  Spin,
  Table,
  Tag,
  Timeline,
  Typography,
} from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  useExecution,
  useExecutions,
  useRetryExecution,
  type ConditionTrace,
  type ExecutionRow,
} from '../../../api/reglas.ts';

export const EXECUTION_COLOR: Record<ExecutionStatus, string> = {
  pendiente: 'default',
  corriendo: 'processing',
  esperando: 'blue',
  reintentando: 'orange',
  completada: 'success',
  fallida: 'error',
  cancelada: 'default',
  salteada: 'warning',
};

const fecha = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-AR') : '—');

/** Dónde ver el registro sobre el que corrió. */
export function recordLink(entidad: string, id: string) {
  if (entidad === 'proyecto') return <Link to={`/app/proyectos/${id}`}>Ver proyecto</Link>;
  if (entidad === 'comprobante') return <Link to={`/app/facturacion/${id}`}>Ver comprobante</Link>;
  if (entidad === 'gasto') return <Link to="/app/gastos">Ver gastos</Link>;
  if (entidad === 'movimiento') return <Link to="/app/finanzas">Ver finanzas</Link>;
  return id;
}

const mostrar = (v: unknown): string => {
  if (v === undefined || v === null || v === '') return '(vacío)';
  if (Array.isArray(v)) return v.map(mostrar).join(', ');
  return typeof v === 'string' ? v : JSON.stringify(v);
};

/** Cada condición con el valor que tenía: «monto = 650000 › es mayor que 500000 ✔». */
export function ConditionsTrace({ traza }: { traza: ConditionTrace[] }) {
  if (!traza.length)
    return <Typography.Text type="secondary">Sin condiciones: corre siempre.</Typography.Text>;
  return (
    <Flex vertical gap={4}>
      {traza.map((c, i) => (
        <Typography.Text key={i}>
          <Tag color={c.ok ? 'success' : 'error'}>{c.ok ? 'Se cumple' : 'No se cumple'}</Tag>
          {c.campo} = <strong>{mostrar(c.actual)}</strong> ›{' '}
          {RULE_OPERATOR_LABELS[c.op as RuleOperator]}
          {c.op === 'vacio' || c.op === 'no_vacio' ? '' : ` ${mostrar(c.valor)}`}
        </Typography.Text>
      ))}
    </Flex>
  );
}

function ExecutionDrawer({ id, onClose }: { id: string | undefined; onClose: () => void }) {
  const { message } = App.useApp();
  const x = useExecution(id);
  const retry = useRetryExecution();
  const d = x.data;
  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title="Detalle de la ejecución"
      size="large"
      destroyOnHidden
    >
      {x.isPending && <Spin description="Cargando" />}
      {x.error && <Alert type="error" showIcon title={x.error.message} />}
      {d && (
        <Flex vertical gap="large">
          <Descriptions
            column={1}
            size="small"
            items={[
              {
                key: 'estado',
                label: 'Estado',
                children: (
                  <Tag color={EXECUTION_COLOR[d.estado]}>{EXECUTION_STATUS_LABELS[d.estado]}</Tag>
                ),
              },
              { key: 'evento', label: 'Disparada por', children: d.evento?.tipo ?? 'Manual' },
              ...(d.evento?.cadena
                ? [
                    {
                      key: 'cadena',
                      label: 'Cadena',
                      children: `La disparó otra regla (profundidad ${String(d.evento.cadena.profundidad + 1)})`,
                    },
                  ]
                : []),
              { key: 'registro', label: 'Registro', children: recordLink(d.entidad, d.registroId) },
              { key: 'version', label: 'Versión de la regla', children: d.version },
              { key: 'creada', label: 'Empezó', children: fecha(d.creada) },
              { key: 'terminada', label: 'Terminó', children: fecha(d.terminada) },
              ...(d.despierta
                ? [{ key: 'despierta', label: 'Sigue', children: fecha(d.despierta) }]
                : []),
            ]}
          />
          {d.error && (
            <Alert type={d.estado === 'fallida' ? 'error' : 'info'} showIcon title={d.error} />
          )}
          {d.estado === 'fallida' && (
            <Button
              type="primary"
              loading={retry.isPending}
              onClick={() => {
                retry.mutate(d.id, {
                  onSuccess: () => void message.success('Se reintenta desde el paso que falló'),
                  onError: (e) => void message.error(e.message),
                });
              }}
            >
              Reintentar
            </Button>
          )}
          <div>
            <Typography.Title level={5}>Condiciones</Typography.Title>
            <ConditionsTrace traza={d.condiciones} />
          </div>
          <div>
            <Typography.Title level={5}>Pasos</Typography.Title>
            {d.pasos.length === 0 ? (
              <Typography.Text type="secondary">Todavía no corrió ningún paso.</Typography.Text>
            ) : (
              <Timeline
                items={d.pasos.map((p) => ({
                  color: p.estado === 'hecho' ? 'green' : p.estado === 'fallo' ? 'red' : 'blue',
                  content: (
                    <Flex vertical>
                      <Typography.Text>
                        Paso {p.indice + 1}: {p.resumen ?? p.error ?? p.tipo}
                      </Typography.Text>
                      <Typography.Text type="secondary">
                        {p.intentos > 1 ? `${String(p.intentos)} intentos · ` : ''}
                        {p.ms === null ? '' : `${String(p.ms)} ms`}
                      </Typography.Text>
                    </Flex>
                  ),
                }))}
              />
            )}
          </div>
        </Flex>
      )}
    </Drawer>
  );
}

/** Historial de ejecuciones (de una regla o de todas), con el detalle en un panel. */
export function ExecutionsTable({ reglaId }: { reglaId?: string }) {
  const [estado, setEstado] = useState<ExecutionStatus>();
  const [abierta, setAbierta] = useState<string>();
  const rows = useExecutions({
    ...(reglaId ? { regla: reglaId } : {}),
    ...(estado ? { estado } : {}),
  });
  return (
    <Flex vertical gap="middle">
      <Select<ExecutionStatus>
        allowClear
        placeholder="Todos los estados"
        style={{ maxWidth: 240 }}
        value={estado ?? null}
        onChange={(v) => {
          setEstado(v);
        }}
        options={EXECUTION_STATUSES.map((s) => ({ value: s, label: EXECUTION_STATUS_LABELS[s] }))}
      />
      {rows.error && <Alert type="error" showIcon title={rows.error.message} />}
      <Table<ExecutionRow>
        rowKey="id"
        size="small"
        loading={rows.isPending}
        dataSource={rows.data ?? []}
        scroll={{ x: 640 }}
        onRow={(r) => ({
          onClick: () => {
            setAbierta(r.id);
          },
          style: { cursor: 'pointer' },
        })}
        locale={{ emptyText: 'Todavía no corrió ninguna regla.' }}
        columns={[
          { title: 'Cuándo', dataIndex: 'creada', render: fecha },
          ...(reglaId ? [] : [{ title: 'Regla', dataIndex: 'regla' }]),
          {
            title: 'Estado',
            dataIndex: 'estado',
            render: (s: ExecutionStatus) => (
              <Tag color={EXECUTION_COLOR[s]}>{EXECUTION_STATUS_LABELS[s]}</Tag>
            ),
          },
          { title: 'Registro', render: (_, r) => r.entidad },
          { title: 'Detalle', dataIndex: 'error', render: (e: string | null) => e ?? '' },
        ]}
      />
      <ExecutionDrawer
        id={abierta}
        onClose={() => {
          setAbierta(undefined);
        }}
      />
    </Flex>
  );
}
