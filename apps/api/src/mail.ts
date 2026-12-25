import type { Logger } from 'pino';

export interface Mail {
  to: string;
  subject: string;
  html: string;
  text: string;
  adjuntos?: { nombre: string; contenido: Buffer }[];
}

export interface Mailer {
  enviar(mail: Mail): Promise<void>;
}

/** Resend por su API HTTP (sin SDK): un POST con el adjunto en base64. */
export function createResendMailer(apiKey: string, from: string): Mailer {
  return {
    async enviar(mail) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from,
          to: [mail.to],
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
          attachments: mail.adjuntos?.map((a) => ({
            filename: a.nombre,
            content: a.contenido.toString('base64'),
          })),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        throw new Error(`Resend respondió ${String(res.status)}: ${await res.text()}`);
      }
    },
  };
}

/**
 * Sin clave de Resend (desarrollo y tests): el mail queda en el log y en `bandeja`, para verlo
 * en la consola o comprobarlo en un test. No sale nada a internet.
 */
export function createBandejaMailer(logger?: Logger): Mailer & { bandeja: Mail[] } {
  const bandeja: Mail[] = [];
  return {
    bandeja,
    enviar(mail) {
      bandeja.push(mail);
      if (bandeja.length > 50) bandeja.shift();
      logger?.warn(
        { to: mail.to, subject: mail.subject, adjuntos: mail.adjuntos?.map((a) => a.nombre) },
        'Mail de desarrollo (sin RESEND_API_KEY no se envía)',
      );
      return Promise.resolve();
    },
  };
}

/** Escapa texto para meterlo en el HTML de un mail. */
export function escaparHtml(texto: string): string {
  return texto.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );
}
