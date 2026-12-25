import express from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppError, errorHandler } from './errors.js';

/** Una API mínima que falla con el error dado. */
function apiQueFalla(err: unknown) {
  const app = express();
  app.use(express.json({ limit: '1kb' }));
  app.post('/', () => {
    throw err;
  });
  app.get('/cosas/:id', (_req, res) => res.json({}));
  app.use(errorHandler(pino({ level: 'silent' })));
  return app;
}

describe('errorHandler', () => {
  it('los errores del pedido son 4xx, no 500', async () => {
    const app = apiQueFalla(new Error('no llega'));
    const roto = await request(app).post('/').set('Content-Type', 'application/json').send('{"a":');
    expect(roto.status).toBe(400);
    expect(roto.body).toMatchObject({ error: { code: 'datos_invalidos' } });
    const enorme = await request(app)
      .post('/')
      .send({ a: 'x'.repeat(2000) });
    expect(enorme.status).toBe(413);
    expect((await request(app).get('/cosas/%E0%A4%A')).status).toBe(400);
    // `22P02`: Postgres no pudo leer un uuid o un número.
    const uuid = apiQueFalla(Object.assign(new Error('invalid input syntax'), { code: '22P02' }));
    expect((await request(uuid).post('/').send({})).status).toBe(400);
  });

  it('respeta los errores de negocio y no cuenta los internos', async () => {
    const negocio = await request(apiQueFalla(new AppError(409, 'cerrado', 'Ya está cerrado.')))
      .post('/')
      .send({});
    expect(negocio.status).toBe(409);
    expect(negocio.body).toEqual({ error: { code: 'cerrado', message: 'Ya está cerrado.' } });
    const interno = await request(apiQueFalla(new Error('clave secreta')))
      .post('/')
      .send({});
    expect(interno.status).toBe(500);
    expect(JSON.stringify(interno.body)).not.toContain('secreta');
  });
});
