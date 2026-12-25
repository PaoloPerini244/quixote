import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from './migrator.js';

describe('migrador', () => {
  it('lista todas las migraciones de la carpeta, en orden', () => {
    const archivos = readdirSync(path.join(import.meta.dirname, 'migrations'))
      .filter((f) => f.endsWith('.ts'))
      .map((f) => f.replace(/\.ts$/, ''))
      .sort();
    expect(Object.keys(MIGRATIONS)).toEqual(archivos);
  });
});
