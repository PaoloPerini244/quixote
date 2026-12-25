import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import {
  RULE_OPERATOR_LABELS,
  RULE_OPERATORS,
  type RuleCondition,
  type RuleConditionGroupShape,
  type RuleDefinition,
  type RuleOperator,
} from '@quixote/shared';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  Empty,
  Flex,
  Input,
  InputNumber,
  List,
  Radio,
  Segmented,
  Select,
  Spin,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { ApiError } from '../../../api/http.ts';
import {
  useDeleteRule,
  useRule,
  useRuleCatalog,
  useRuleRecords,
  useRuleStatus,
  useSaveRule,
  useSimulate,
  type Catalog,
  type CatalogField,
  type CatalogParam,
  type Simulation,
} from '../../../api/reglas.ts';
import { ConditionsTrace, ExecutionsTable } from './ejecuciones.tsx';
import { RULE_STATUS_COLOR, RULE_STATUS_LABEL } from './lista.tsx';

type Paso = RuleDefinition['pasos'][number];
type Condicion = RuleCondition;
type Escalar = string | number | boolean | null;

const NUEVA: RuleDefinition = {
  disparador: { tipo: 'evento', evento: 'proyecto.creado' },
  pasos: [
    { tipo: 'accion', accion: 'tarea.crear', params: { titulo: '', tipo: 'tarea', vence_dias: 1 } },
  ],
};

function entidadDe(def: RuleDefinition, catalog: Catalog): string | undefined {
  const d = def.disparador;
  if (d.tipo !== 'evento') return d.entidad;
  return catalog.disparadores.find((x) => x.tipo === 'evento' && x.clave === d.evento)?.entidad;
}

// ─── Cuándo ───

function TriggerPicker({
  def,
  catalog,
  onChange,
}: {
  def: RuleDefinition;
  catalog: Catalog;
  onChange: (d: RuleDefinition['disparador']) => void;
}) {
  const d = def.disparador;
  const value = d.tipo === 'evento' ? `evento|${d.evento}` : `${d.tipo}|${d.entidad}`;
  const grupo = (tipo: string, label: string) => ({
    label,
    options: catalog.disparadores
      .filter((x) => x.tipo === tipo)
      .map((x) => ({
        value: `${x.tipo}|${tipo === 'evento' ? x.clave : x.entidad}`,
        label: x.etiqueta,
      })),
  });
  return (
    <Flex gap="small" wrap align="center">
      <Select
        aria-label="Disparador"
        style={{ minWidth: 280 }}
        value={value}
        options={[
          grupo('evento', 'Cuando pasa algo'),
          grupo('inactividad', 'Por inactividad'),
          grupo('manual', 'Manual'),
        ]}
        onChange={(v: string) => {
          const [tipo, clave = ''] = v.split('|');
          if (tipo === 'evento') onChange({ tipo: 'evento', evento: clave });
          else if (tipo === 'inactividad')
            onChange({ tipo: 'inactividad', entidad: clave, dias: 7 });
          else onChange({ tipo: 'manual', entidad: clave });
        }}
      />
      {d.tipo === 'inactividad' && (
        <Flex gap="small" align="center">
          <InputNumber
            aria-label="Días sin movimiento"
            min={1}
            max={365}
            value={d.dias}
            onChange={(v) => {
              onChange({ ...d, dias: v ?? 7 });
            }}
          />
          <Typography.Text>días sin movimiento</Typography.Text>
        </Flex>
      )}
    </Flex>
  );
}

// ─── Si ───

function ValueInput({
  campo,
  cond,
  onChange,
}: {
  campo: CatalogField | undefined;
  cond: Condicion;
  onChange: (v: Escalar | Escalar[]) => void;
}) {
  if (cond.op === 'vacio' || cond.op === 'no_vacio') return null;
  if (cond.op === 'en')
    return (
      <Select
        aria-label="Valores"
        mode="tags"
        style={{ minWidth: 200 }}
        value={Array.isArray(cond.valor) ? (cond.valor as string[]) : []}
        options={campo?.opciones?.map((o) => ({ value: o.valor, label: o.etiqueta })) ?? []}
        onChange={(v: string[]) => {
          onChange(v);
        }}
      />
    );
  if (campo?.tipo === 'opcion')
    return (
      <Select
        aria-label="Valor"
        style={{ minWidth: 160 }}
        value={typeof cond.valor === 'string' ? cond.valor : null}
        options={campo.opciones?.map((o) => ({ value: o.valor, label: o.etiqueta })) ?? []}
        onChange={(v: string) => {
          onChange(v);
        }}
      />
    );
  if (campo?.tipo === 'numero')
    return (
      <InputNumber
        aria-label="Valor"
        value={typeof cond.valor === 'number' ? cond.valor : null}
        onChange={(v) => {
          onChange(v);
        }}
      />
    );
  return (
    <Input
      aria-label="Valor"
      style={{ maxWidth: 220 }}
      value={typeof cond.valor === 'string' ? cond.valor : ''}
      placeholder={campo?.tipo === 'fecha' ? 'AAAA-MM-DD' : ''}
      onChange={(e) => {
        onChange(e.target.value);
      }}
    />
  );
}

function ConditionsEditor({
  value,
  campos,
  vacio,
  onChange,
}: {
  value: RuleConditionGroupShape | undefined;
  campos: CatalogField[];
  vacio: string;
  onChange: (g: RuleConditionGroupShape | undefined) => void;
}) {
  const modo: 'todas' | 'alguna' = value && 'alguna' in value ? 'alguna' : 'todas';
  const items = (value ? ('alguna' in value ? value.alguna : value.todas) : []).filter(
    (c): c is Condicion => 'campo' in c,
  );
  const set = (lista: Condicion[], m = modo) => {
    onChange(lista.length ? (m === 'todas' ? { todas: lista } : { alguna: lista }) : undefined);
  };
  const cambiar = (i: number, c: Partial<Condicion>) => {
    set(items.map((x, j) => (j === i ? { ...x, ...c } : x)));
  };
  return (
    <Flex vertical gap="small">
      {items.length > 1 && (
        <Segmented
          value={modo}
          onChange={(m) => {
            set(items, m as 'todas' | 'alguna');
          }}
          options={[
            { value: 'todas', label: 'Se cumplen todas' },
            { value: 'alguna', label: 'Se cumple alguna' },
          ]}
        />
      )}
      {items.length === 0 && <Typography.Text type="secondary">{vacio}</Typography.Text>}
      {items.map((c, i) => {
        const campo = campos.find((f) => f.clave === c.campo);
        return (
          <Flex key={i} gap="small" wrap align="center">
            <Select
              aria-label="Campo"
              style={{ minWidth: 200 }}
              value={c.campo}
              options={campos.map((f) => ({ value: f.clave, label: f.etiqueta }))}
              onChange={(v: string) => {
                cambiar(i, { campo: v, valor: undefined });
              }}
            />
            <Select
              aria-label="Operador"
              style={{ minWidth: 180 }}
              value={c.op}
              options={RULE_OPERATORS.map((op) => ({ value: op, label: RULE_OPERATOR_LABELS[op] }))}
              onChange={(op: RuleOperator) => {
                cambiar(i, { op });
              }}
            />
            <ValueInput
              campo={campo}
              cond={c}
              onChange={(valor) => {
                cambiar(i, { valor });
              }}
            />
            <Button
              type="text"
              icon={<DeleteOutlined />}
              aria-label="Quitar condición"
              onClick={() => {
                set(items.filter((_, j) => j !== i));
              }}
            />
          </Flex>
        );
      })}
      <Button
        icon={<PlusOutlined />}
        style={{ alignSelf: 'flex-start' }}
        disabled={!campos.length}
        onClick={() => {
          set([...items, { campo: campos[0]?.clave ?? '', op: 'igual', valor: '' }]);
        }}
      >
        Agregar condición
      </Button>
    </Flex>
  );
}

// ─── Hacer ───

function ParamInput({
  p,
  value,
  onChange,
}: {
  p: CatalogParam;
  value: unknown;
  onChange: (v: Escalar) => void;
}) {
  const label = `${p.etiqueta}${p.requerido ? ' *' : ''}`;
  let input;
  if (p.tipo === 'opcion')
    input = (
      <Select
        aria-label={p.etiqueta}
        value={typeof value === 'string' ? value : null}
        options={p.opciones?.map((o) => ({ value: o.valor, label: o.etiqueta })) ?? []}
        onChange={(v: string) => {
          onChange(v);
        }}
      />
    );
  else if (p.tipo === 'numero')
    input = (
      <InputNumber
        aria-label={p.etiqueta}
        {...(p.min !== undefined ? { min: p.min } : {})}
        {...(p.max !== undefined ? { max: p.max } : {})}
        value={typeof value === 'number' ? value : null}
        onChange={(v) => {
          onChange(v);
        }}
      />
    );
  else if (p.tipo === 'texto_largo')
    input = (
      <Input.TextArea
        aria-label={p.etiqueta}
        autoSize={{ minRows: 2, maxRows: 6 }}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    );
  else
    input = (
      <Input
        aria-label={p.etiqueta}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    );
  return (
    <Flex vertical gap={4}>
      <Typography.Text type="secondary">{label}</Typography.Text>
      {input}
    </Flex>
  );
}

function StepCard({
  paso,
  indice,
  total,
  acciones,
  onChange,
  onMove,
  onRemove,
}: {
  paso: Paso;
  indice: number;
  total: number;
  acciones: Catalog['acciones'];
  onChange: (p: Paso) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
}) {
  const accion = paso.tipo === 'accion' ? acciones.find((a) => a.clave === paso.accion) : undefined;
  return (
    <Card
      size="small"
      title={`Paso ${String(indice + 1)}`}
      extra={
        <Flex>
          <Button
            type="text"
            icon={<ArrowUpOutlined />}
            aria-label={`Subir paso ${String(indice + 1)}`}
            disabled={indice === 0}
            onClick={() => {
              onMove(-1);
            }}
          />
          <Button
            type="text"
            icon={<ArrowDownOutlined />}
            aria-label={`Bajar paso ${String(indice + 1)}`}
            disabled={indice === total - 1}
            onClick={() => {
              onMove(1);
            }}
          />
          <Button
            type="text"
            icon={<DeleteOutlined />}
            aria-label={`Quitar paso ${String(indice + 1)}`}
            disabled={total === 1}
            onClick={onRemove}
          />
        </Flex>
      }
    >
      <Flex vertical gap="small">
        <Select
          aria-label="Qué hacer"
          value={paso.tipo === 'esperar' ? '__esperar' : paso.accion}
          options={[
            ...acciones.map((a) => ({ value: a.clave, label: a.etiqueta })),
            { value: '__esperar', label: 'Esperar' },
          ]}
          onChange={(v: string) => {
            onChange(
              v === '__esperar'
                ? { tipo: 'esperar', dias: 1 }
                : { tipo: 'accion', accion: v, params: {} },
            );
          }}
        />
        {paso.tipo === 'esperar' ? (
          <Flex gap="small" wrap align="center">
            {(['dias', 'horas', 'minutos'] as const).map((k) => (
              <Flex key={k} gap={4} align="center">
                <InputNumber
                  aria-label={k}
                  min={0}
                  value={paso[k] ?? 0}
                  onChange={(v) => {
                    onChange({ ...paso, [k]: v ?? 0 });
                  }}
                />
                <Typography.Text>{k === 'dias' ? 'días' : k}</Typography.Text>
              </Flex>
            ))}
            <Checkbox
              checked={!!paso.habil}
              onChange={(e) => {
                onChange({ ...paso, habil: e.target.checked });
              }}
            >
              Seguir en horario hábil
            </Checkbox>
          </Flex>
        ) : (
          accion?.params.map((p) => (
            <ParamInput
              key={p.clave}
              p={p}
              value={paso.params[p.clave]}
              onChange={(v) => {
                onChange({ ...paso, params: { ...paso.params, [p.clave]: v } });
              }}
            />
          ))
        )}
        {paso.tipo === 'accion' && accion?.params.some((p) => p.tipo.startsWith('texto')) && (
          <Typography.Text type="secondary">
            Podés usar datos del registro entre llaves, por ejemplo {'{nombre}'} o {'{consumo_pct}'}
            .
          </Typography.Text>
        )}
      </Flex>
    </Card>
  );
}

// ─── Simulación ───

function RecordPicker({
  entidad,
  value,
  onChange,
}: {
  entidad: string | undefined;
  value: string | undefined;
  onChange: (v: string) => void;
}) {
  const registros = useRuleRecords(entidad);
  const options = (registros.data ?? []).map((r) => ({ value: r.id, label: r.etiqueta }));
  return (
    <Select
      aria-label="Registro para probar"
      showSearch={{ optionFilterProp: 'label' }}
      style={{ minWidth: 280 }}
      placeholder="Elegí un registro para probar"
      value={value ?? null}
      options={options}
      onChange={onChange}
    />
  );
}

function SimulationResult({ r }: { r: Simulation }) {
  return (
    <Flex vertical gap="middle">
      {r.prueba && (
        <>
          <Alert
            type={r.prueba.coincide ? 'success' : 'info'}
            showIcon
            title={
              r.prueba.coincide
                ? 'Con este registro, la regla correría'
                : 'Con este registro, la regla no correría'
            }
          />
          <div>
            <Typography.Title level={5}>Condiciones</Typography.Title>
            <ConditionsTrace traza={r.prueba.condiciones} />
          </div>
          {r.prueba.coincide && (
            <div>
              <Typography.Title level={5}>Haría esto (sin hacerlo)</Typography.Title>
              <List
                size="small"
                dataSource={r.prueba.pasos}
                renderItem={(p) => (
                  <List.Item>{`${String(p.indice + 1)}. ${p.descripcion}`}</List.Item>
                )}
              />
            </div>
          )}
        </>
      )}
      <Typography.Text>
        En los últimos {r.historia.dias} días se habría disparado{' '}
        <strong>{r.historia.veces}</strong> {r.historia.veces === 1 ? 'vez' : 'veces'}
        {r.historia.registros.length
          ? ` sobre ${String(r.historia.registros.length)} registro(s)`
          : ''}
        .
      </Typography.Text>
    </Flex>
  );
}

function SimulationPanel({ def, entidad }: { def: RuleDefinition; entidad: string | undefined }) {
  const [registroId, setRegistroId] = useState<string>();
  const simulate = useSimulate();
  return (
    <Card title="Simular" size="small">
      <Flex vertical gap="middle">
        <Typography.Text type="secondary">
          Simular no hace nada de verdad ni cuenta en el cupo: muestra qué haría con un registro y
          cuántas veces se habría disparado en los últimos 30 días.
        </Typography.Text>
        <Flex gap="small" wrap>
          <RecordPicker entidad={entidad} value={registroId} onChange={setRegistroId} />
          <Button
            loading={simulate.isPending}
            onClick={() => {
              simulate.mutate({ definicion: def, ...(registroId ? { registroId } : {}) });
            }}
          >
            Simular
          </Button>
        </Flex>
        {simulate.error && <Alert type="error" showIcon title={simulate.error.message} />}
        {simulate.data && <SimulationResult r={simulate.data} />}
      </Flex>
    </Card>
  );
}

// ─── Pantalla ───

function Builder({
  id,
  inicial,
  nombreInicial,
  plantilla,
}: {
  id?: string;
  inicial: RuleDefinition;
  nombreInicial: string;
  plantilla?: string;
}) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const catalog = useRuleCatalog();
  const save = useSaveRule(id);
  const [nombre, setNombre] = useState(nombreInicial);
  const [def, setDef] = useState<RuleDefinition>(inicial);
  const [enCurso, setEnCurso] = useState<'seguir' | 'cancelar'>('seguir');

  if (catalog.isPending) return <Spin description="Cargando" />;
  if (catalog.error) return <Alert type="error" showIcon title={catalog.error.message} />;
  const cat = catalog.data;
  const entidad = entidadDe(def, cat);
  const campos = cat.entidades.find((e) => e.clave === entidad)?.campos ?? [];
  const acciones = cat.acciones.filter(
    (a) => !a.entidades.length || (entidad && a.entidades.includes(entidad)),
  );
  const setPasos = (pasos: Paso[]) => {
    setDef({ ...def, pasos });
  };
  const conGrupo = (k: 'condiciones' | 'salida', g: RuleConditionGroupShape | undefined) => {
    const { condiciones, salida, ...base } = def;
    const c = k === 'condiciones' ? g : condiciones;
    const s = k === 'salida' ? g : salida;
    setDef({ ...base, ...(c ? { condiciones: c } : {}), ...(s ? { salida: s } : {}) });
  };
  // La API junta los motivos en el mensaje del error («La regla no es válida. …»).
  const errores = save.error instanceof ApiError ? [save.error.message] : [];

  return (
    <Flex vertical gap="middle">
      <Input
        aria-label="Nombre de la regla"
        placeholder="Nombre de la regla"
        value={nombre}
        onChange={(e) => {
          setNombre(e.target.value);
        }}
      />
      <Card size="small" title="Cuando">
        <TriggerPicker
          def={def}
          catalog={cat}
          onChange={(disparador) => {
            const otra = entidadDe({ ...def, disparador }, cat) !== entidad;
            // Si cambia la entidad, las condiciones de la anterior ya no aplican.
            setDef(otra ? { disparador, pasos: def.pasos } : { ...def, disparador });
          }}
        />
      </Card>
      <Card size="small" title="Si">
        <ConditionsEditor
          value={def.condiciones}
          campos={campos}
          vacio="Sin condiciones: corre siempre."
          onChange={(g) => {
            conGrupo('condiciones', g);
          }}
        />
      </Card>
      <Card size="small" title="Hacer">
        <Flex vertical gap="small">
          {def.pasos.map((paso, i) => (
            <StepCard
              key={i}
              paso={paso}
              indice={i}
              total={def.pasos.length}
              acciones={acciones}
              onChange={(p) => {
                setPasos(def.pasos.map((x, j) => (j === i ? p : x)));
              }}
              onRemove={() => {
                setPasos(def.pasos.filter((_, j) => j !== i));
              }}
              onMove={(delta) => {
                const pasos = [...def.pasos];
                const [x] = pasos.splice(i, 1);
                if (x) pasos.splice(i + delta, 0, x);
                setPasos(pasos);
              }}
            />
          ))}
          <Button
            icon={<PlusOutlined />}
            style={{ alignSelf: 'flex-start' }}
            disabled={def.pasos.length >= 20}
            onClick={() => {
              setPasos([
                ...def.pasos,
                { tipo: 'accion', accion: acciones[0]?.clave ?? '', params: {} },
              ]);
            }}
          >
            Agregar paso
          </Button>
        </Flex>
      </Card>
      {def.pasos.some((p) => p.tipo === 'esperar') && (
        <Card size="small" title="Cortar la secuencia si…">
          <ConditionsEditor
            value={def.salida}
            campos={campos}
            vacio="Al despertar de cada espera se vuelven a mirar las condiciones. Sumá acá lo que debería cortarla (por ejemplo, el presupuesto se aceptó)."
            onChange={(g) => {
              conGrupo('salida', g);
            }}
          />
        </Card>
      )}
      <SimulationPanel def={def} entidad={entidad} />
      {errores.length > 0 && (
        <Alert
          type="error"
          showIcon
          title="La regla tiene errores"
          description={errores.join(' ')}
        />
      )}
      {id && (
        <Radio.Group
          value={enCurso}
          onChange={(e) => {
            setEnCurso(e.target.value as 'seguir' | 'cancelar');
          }}
        >
          <Radio value="seguir">Las ejecuciones que están esperando siguen con su versión</Radio>
          <Radio value="cancelar">Cancelar las que están esperando</Radio>
        </Radio.Group>
      )}
      <Flex gap="small">
        <Button
          type="primary"
          loading={save.isPending}
          onClick={() => {
            save.mutate(
              {
                nombre,
                definicion: def,
                ...(plantilla ? { plantilla } : {}),
                ...(id ? { enCurso } : {}),
              },
              {
                onSuccess: (r) => {
                  if (id) void message.success(`Guardada como versión ${String(r.version ?? '')}`);
                  else {
                    void message.success(
                      'Regla creada inactiva: simulala y activala cuando esté lista',
                    );
                    void navigate(`/app/automatizaciones/${r.id ?? ''}`, {
                      replace: true,
                    });
                  }
                },
                onError: (e) => void message.error(e.message),
              },
            );
          }}
        >
          Guardar
        </Button>
        <Button onClick={() => void navigate('/app/automatizaciones')}>Volver</Button>
      </Flex>
    </Flex>
  );
}

/** Constructor de reglas: /automatizaciones/nueva (en blanco o desde una plantilla) y /automatizaciones/:id. */
export function ReglaEditor() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const catalog = useRuleCatalog();
  const rule = useRule(id);
  const status = useRuleStatus();
  const remove = useDeleteRule();
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const [version, setVersion] = useState<number>();

  if (!id) {
    const p = catalog.data?.plantillas.find((x) => x.clave === params.get('plantilla'));
    if (catalog.isPending) return <Spin description="Cargando" />;
    return (
      <Flex vertical gap="middle">
        <Typography.Title level={3} style={{ margin: 0 }}>
          Nueva regla
        </Typography.Title>
        {p && (
          <Typography.Text type="secondary">
            Desde la plantilla «{p.nombre}». {p.descripcion}
          </Typography.Text>
        )}
        <Builder
          key={p?.clave ?? 'nueva'}
          inicial={p?.definicion ?? NUEVA}
          nombreInicial={p?.nombre ?? ''}
          {...(p ? { plantilla: p.clave } : {})}
        />
      </Flex>
    );
  }
  if (rule.isPending) return <Spin description="Cargando" />;
  if (rule.error) return <Alert type="error" showIcon title="No existe o no tenés acceso" />;
  const r = rule.data;
  const vista = r.versiones.find((v) => v.version === version);

  return (
    <Flex vertical gap="middle">
      <Flex justify="space-between" align="center" wrap gap="small">
        <Flex gap="small" align="center">
          <Typography.Title level={3} style={{ margin: 0 }}>
            {r.nombre}
          </Typography.Title>
          <Tag color={RULE_STATUS_COLOR[r.estado]}>{RULE_STATUS_LABEL[r.estado]}</Tag>
        </Flex>
        <Flex gap="small" wrap>
          {r.estado !== 'activa' && (
            <Button
              type="primary"
              loading={status.isPending}
              onClick={() => {
                status.mutate(
                  { id: r.id, estado: 'activa' },
                  {
                    onSuccess: () => void message.success('Regla activa'),
                    onError: (e) => void message.error(e.message),
                  },
                );
              }}
            >
              Activar
            </Button>
          )}
          {r.estado === 'activa' && (
            <Button
              onClick={() => {
                status.mutate(
                  { id: r.id, estado: 'pausada' },
                  {
                    onSuccess: () => void message.success('Pausada: las esperas quedan congeladas'),
                    onError: (e) => void message.error(e.message),
                  },
                );
              }}
            >
              Pausar
            </Button>
          )}
          <Button
            danger
            onClick={() =>
              void modal.confirm({
                title: '¿Borrar la regla?',
                content: 'Se borran también sus versiones y su historial.',
                okText: 'Borrar',
                okButtonProps: { danger: true },
                cancelText: 'Cancelar',
                onOk: () =>
                  remove.mutateAsync(r.id).then(() => {
                    void navigate('/app/automatizaciones');
                  }),
              })
            }
          >
            Borrar
          </Button>
        </Flex>
      </Flex>
      <Tabs
        items={[
          {
            key: 'constructor',
            label: 'Constructor',
            children: r.definicion ? (
              <Builder
                key={`${r.id}-${String(r.version)}-${String(version ?? 'actual')}`}
                id={r.id}
                inicial={vista?.definicion ?? r.definicion}
                nombreInicial={r.nombre}
              />
            ) : (
              <Empty />
            ),
          },
          {
            key: 'versiones',
            label: `Versiones (${String(r.versiones.length)})`,
            children: (
              <List
                dataSource={r.versiones}
                renderItem={(v) => (
                  <List.Item
                    actions={
                      v.version === r.version
                        ? [<Tag key="actual">Actual</Tag>]
                        : [
                            <Button
                              key="cargar"
                              onClick={() => {
                                setVersion(v.version);
                              }}
                            >
                              Cargar en el constructor
                            </Button>,
                          ]
                    }
                  >
                    <List.Item.Meta
                      title={`Versión ${String(v.version)}`}
                      description={`${new Date(v.creada).toLocaleString('es-AR')} · ${String(v.definicion.pasos.length)} paso(s)`}
                    />
                  </List.Item>
                )}
              />
            ),
          },
          { key: 'historial', label: 'Historial', children: <ExecutionsTable reglaId={r.id} /> },
        ]}
      />
    </Flex>
  );
}
