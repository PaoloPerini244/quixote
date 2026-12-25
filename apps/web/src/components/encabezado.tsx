import { Flex, Typography } from 'antd';
import type { ReactNode } from 'react';

/** Título de cada pantalla de la app, con su bajada y sus acciones a la derecha. */
export function Encabezado({
  titulo,
  bajada,
  extra,
}: {
  titulo: ReactNode;
  bajada?: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <Flex justify="space-between" align="flex-start" gap="middle" wrap>
      <div>
        <Typography.Title level={2} style={{ marginTop: 0, marginBottom: bajada ? 4 : 0 }}>
          {titulo}
        </Typography.Title>
        {bajada && (
          <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
            {bajada}
          </Typography.Paragraph>
        )}
      </div>
      {extra && (
        <Flex gap="small" wrap>
          {extra}
        </Flex>
      )}
    </Flex>
  );
}
