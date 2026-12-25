import { EventEmitter } from 'node:events';
import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createPool } from './index.js';

describe('createPool', () => {
  it('una conexión cortada se informa y no tira abajo el proceso', async () => {
    const alFallar = vi.fn();
    const pool = createPool('postgresql://nadie@127.0.0.1:1/nada', 1, alFallar);
    const client = new EventEmitter() as unknown as pg.PoolClient;
    pool.emit('connect', client);
    const corte = new Error('Connection terminated unexpectedly');
    // Sin quien escuche, `emit('error')` lanza: es lo que mata al proceso de Node.
    expect(() => client.emit('error', corte)).not.toThrow();
    expect(() => pool.emit('error', corte, client)).not.toThrow();
    expect(alFallar).toHaveBeenCalledExactlyOnceWith(corte);
    await pool.end();
  });
});
