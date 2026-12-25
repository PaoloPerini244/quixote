// Genera OWNER_PASSWORD_HASH (argon2id, parámetros de OWASP) sin que la contraseña quede en el
// historial de la terminal: se escribe a ciegas. Uso: pnpm --filter @quixote/api owner:hash
import argon2 from 'argon2';
import { stdin, stdout } from 'node:process';

stdout.write('Contraseña del dueño (mínimo 15 caracteres): ');
stdin.setRawMode(true);
let password = '';
for await (const chunk of stdin) {
  const key = String(chunk);
  if (key === '\r' || key === '\n') break;
  if (key === '\u0003') process.exit(1);
  password = key === '\u007f' ? password.slice(0, -1) : password + key;
}
stdin.setRawMode(false);
stdout.write('\n');
if (password.length < 15) {
  console.error('Muy corta: con un solo factor, 15 caracteres como mínimo (NIST 800-63B).');
  process.exit(1);
}
const hash = await argon2.hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
console.log(`OWNER_PASSWORD_HASH='${hash}'`);
process.exit(0);
