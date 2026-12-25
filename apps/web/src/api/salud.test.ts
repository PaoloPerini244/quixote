import { describe, expect, it } from 'vitest';
import { fetchHealth } from './salud.ts';

const reply = (body: unknown, status = 200) =>
  (() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as typeof fetch;

describe('fetchHealth', () => {
  it('lee la salud aunque la API responda 503', async () => {
    const body = { estado: 'degradado', base: 'caido', ia: 'ok', version: 'dev' };
    await expect(fetchHealth(reply(body, 503))).resolves.toEqual(body);
  });

  it('rechaza una respuesta con otra forma', async () => {
    await expect(fetchHealth(reply({ ok: true }))).rejects.toThrow();
  });
});
