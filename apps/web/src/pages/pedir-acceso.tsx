import type { PedidoAcceso } from '@quixote/shared';
import { Alert, Button, Form, Input, Result } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { usePedirAcceso } from '../api/acceso.ts';
import { AuthCard } from '../components/auth-card.tsx';
import { Turnstile } from '../components/turnstile.tsx';
import { ProgressButton } from '../craft/index.tsx';

type Campos = Omit<PedidoAcceso, 'turnstileToken'>;

/** Formulario público: el dueño lo revisa en /admin y manda el enlace de invitación. */
export function PedirAcceso() {
  const pedir = usePedirAcceso();
  const [token, setToken] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);

  if (pedir.isSuccess) {
    return (
      <AuthCard title="Pedir acceso">
        <Result
          status="success"
          title="¡Pedido enviado!"
          subTitle="Cuando lo apruebe te llega un enlace para entrar a tu cuenta de ejemplo. Vale 7 días."
          extra={
            <Link to="/">
              <Button>Volver al inicio</Button>
            </Link>
          }
        />
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Pedir acceso a la demo"
      footer="Cada persona recibe su propia empresa de ejemplo, que se borra a los 7 días."
    >
      <Form<Campos>
        layout="vertical"
        requiredMark={false}
        onFinish={(campos) => {
          if (!token) return;
          pedir.mutate(
            { ...campos, turnstileToken: token },
            {
              // Cada verificación sirve una sola vez: para reintentar hace falta otra.
              onError: () => {
                setToken(null);
                setIntento((n) => n + 1);
              },
            },
          );
        }}
      >
        <Form.Item
          label="Nombre"
          name="nombre"
          rules={[{ required: true, min: 2, message: 'Contanos tu nombre' }]}
        >
          <Input autoComplete="name" maxLength={80} />
        </Form.Item>
        <Form.Item
          label="Mail"
          name="email"
          rules={[{ required: true, type: 'email', message: 'Ingresá un mail válido' }]}
        >
          <Input autoComplete="email" maxLength={160} />
        </Form.Item>
        <Form.Item label="Empresa (opcional)" name="empresa">
          <Input autoComplete="organization" maxLength={120} />
        </Form.Item>
        <Form.Item label="¿Para qué la querés probar? (opcional)" name="mensaje">
          <Input.TextArea rows={3} maxLength={1000} />
        </Form.Item>
        <Form.Item>
          <Turnstile key={intento} onToken={setToken} />
        </Form.Item>
        {pedir.isError && (
          <Alert type="error" showIcon title={pedir.error.message} style={{ marginBottom: 16 }} />
        )}
        <ProgressButton
          type="primary"
          htmlType="submit"
          block
          busy={pedir.isPending}
          disabled={!token}
        >
          Enviar pedido
        </ProgressButton>
      </Form>
    </AuthCard>
  );
}
