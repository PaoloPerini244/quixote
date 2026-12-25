import { Button, Result, Spin } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useCanjear } from '../api/acceso.ts';
import { ApiError } from '../api/http.ts';
import { AuthCard } from '../components/auth-card.tsx';

/** /invitacion#<token>: el token viaja en el fragmento, así no llega a logs ni al Referer. */
export function Invitacion() {
  const canjear = useCanjear();
  const navigate = useNavigate();
  const [token] = useState(() => window.location.hash.slice(1));
  const enviado = useRef(false);
  const { mutate } = canjear;

  useEffect(() => {
    if (enviado.current || !token) return;
    enviado.current = true;
    // Se saca el token de la barra de direcciones y del historial.
    window.history.replaceState(null, '', window.location.pathname);
    mutate(token, { onSuccess: () => void navigate('/app', { replace: true }) });
  }, [mutate, navigate, token]);

  // Solo un 4xx dice que el enlace no vale: sin red o con el servidor caído, se puede reintentar.
  const { error } = canjear;
  const reintentable =
    canjear.isError && !(error instanceof ApiError && error.status < 500 && error.status !== 429);
  if (token && reintentable) {
    return (
      <AuthCard title="Invitación">
        <Result
          status="warning"
          title="No pudimos abrir tu cuenta"
          subTitle="El servidor no respondió. Tu enlace sigue valiendo: probá de nuevo."
          extra={
            <Button
              type="primary"
              onClick={() => {
                mutate(token, { onSuccess: () => void navigate('/app', { replace: true }) });
              }}
            >
              Reintentar
            </Button>
          }
        />
      </AuthCard>
    );
  }
  if (canjear.isError || !token) {
    return (
      <AuthCard title="Invitación">
        <Result
          status="warning"
          title="El enlace no es válido"
          subTitle="Puede haber vencido o haber sido reemplazado por uno nuevo. Podés pedir acceso otra vez."
          extra={
            <Link to="/pedir-acceso">
              <Button type="primary">Pedir acceso</Button>
            </Link>
          }
        />
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Invitación">
      <Spin description="Preparando tu empresa de ejemplo…" size="large">
        <div style={{ minHeight: 160 }} />
      </Spin>
    </AuthCard>
  );
}
