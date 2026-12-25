import { Button, Result } from 'antd';
import { useNavigate } from 'react-router';

export function EnConstruccion() {
  const navigate = useNavigate();
  return (
    <Result
      status="info"
      title="En construcción"
      subTitle="Este módulo llega en un próximo hito."
      extra={
        <Button type="primary" onClick={() => void navigate(-1)}>
          Volver
        </Button>
      }
    />
  );
}
