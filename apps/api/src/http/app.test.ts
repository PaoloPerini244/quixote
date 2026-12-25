import { HEALTH_PATH, healthResponseSchema } from '@quixote/shared';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { HealthDeps } from './health.js';

const logger = pino({ level: 'silent' });
const iaOk = (() => Promise.resolve(new Response('{}'))) as typeof fetch;
const iaDown = (() => Promise.reject(new Error('ECONNREFUSED'))) as typeof fetch;

function app(health: Partial<HealthDeps>) {
  return createApp({
    logger,
    health: { pingDb: () => Promise.resolve(true), version: 'test', ...health },
  });
}

describe(HEALTH_PATH, () => {
  it('responde 200 con la base y la IA sanas', async () => {
    const res = await request(app({ iaUrl: 'http://ia', fetchFn: iaOk })).get(HEALTH_PATH);
    expect(res.status).toBe(200);
    expect(healthResponseSchema.parse(res.body)).toEqual({
      estado: 'ok',
      base: 'ok',
      ia: 'ok',
      version: 'test',
    });
  });

  it('sigue en 200 si la IA está caída (solo se informa)', async () => {
    const res = await request(app({ iaUrl: 'http://ia', fetchFn: iaDown })).get(HEALTH_PATH);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ estado: 'ok', ia: 'caido' });
  });

  it('informa la IA sin configurar y 503 si la base no responde', async () => {
    const res = await request(app({ pingDb: () => Promise.resolve(false) })).get(HEALTH_PATH);
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ estado: 'degradado', base: 'caido', ia: 'sin_configurar' });
  });

  it('responde 404 con el formato de error', async () => {
    const res = await request(app({})).get('/api/no-existe');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: { code: 'not_found' } });
  });
});
