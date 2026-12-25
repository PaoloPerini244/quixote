import { BellOutlined } from '@ant-design/icons';
import type { Aviso } from '@quixote/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Empty, Flex, Popover, Typography, theme } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api/http.ts';
import { diaDe, fecha } from '../formato.ts';

/**
 * La campana: los avisos que dejaron las reglas para la persona en uso (con «ver como», los de esa
 * persona). Se refresca cada minuto; abrir un aviso lleva a su pantalla y lo marca como leído.
 */
export function Avisos() {
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const avisos = useQuery({
    queryKey: ['avisos'],
    queryFn: () => api<Aviso[]>('/api/avisos'),
    refetchInterval: 60_000,
  });
  const leer = useMutation({
    mutationFn: (ids?: string[]) =>
      api('/api/avisos/leidos', { method: 'POST', body: ids ? { ids } : {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['avisos'] }),
  });
  const lista = avisos.data ?? [];
  const sinLeer = lista.filter((a) => !a.leido).length;

  const contenido = (
    <Flex vertical gap={4} style={{ width: 320, maxHeight: 420, overflowY: 'auto' }}>
      {lista.length === 0 && (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={avisos.isError ? 'No se pudieron cargar los avisos' : 'Sin avisos por ahora'}
        />
      )}
      {lista.map((a) => (
        <Button
          key={a.id}
          type="text"
          block
          style={{ height: 'auto', padding: '8px 10px', textAlign: 'start', whiteSpace: 'normal' }}
          onClick={() => {
            if (!a.leido) leer.mutate([a.id]);
            setOpen(false);
            if (a.enlace) void navigate(a.enlace);
          }}
        >
          <Flex vertical gap={2} style={{ width: '100%' }}>
            <Typography.Text strong={!a.leido}>
              {!a.leido && (
                <Badge status="processing" style={{ marginInlineEnd: 6 }} aria-label="Sin leer" />
              )}
              {a.titulo}
            </Typography.Text>
            {a.detalle && (
              <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
                {a.detalle}
              </Typography.Text>
            )}
            <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
              {fecha(diaDe(a.creadoEl))}
            </Typography.Text>
          </Flex>
        </Button>
      ))}
    </Flex>
  );

  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      open={open}
      onOpenChange={setOpen}
      title={
        <Flex justify="space-between" align="center">
          <span>Avisos</span>
          {sinLeer > 0 && (
            <Button
              size="small"
              type="link"
              onClick={() => {
                leer.mutate(undefined);
              }}
            >
              Marcar todo como leído
            </Button>
          )}
        </Flex>
      }
      content={contenido}
    >
      <Badge count={sinLeer} size="small" offset={[-4, 4]}>
        <Button
          type="text"
          icon={<BellOutlined />}
          aria-label={sinLeer ? `Avisos: ${String(sinLeer)} sin leer` : 'Avisos'}
        />
      </Badge>
    </Popover>
  );
}
