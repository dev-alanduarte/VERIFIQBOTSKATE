import 'dotenv/config';
import { pool, initSchema, createApiToken } from '../src/db.js';
import { generateToken, hashToken } from '../src/services/tokens.js';

const clientName = process.argv[2];
if (!clientName) {
  console.error('Uso: npm run token:create -- "Nome do cliente"');
  process.exit(1);
}

await initSchema();

const token = generateToken();
const record = await createApiToken(clientName, hashToken(token));

console.log('Token criado. Copie AGORA — não é possível recuperar depois (só o hash fica salvo):');
console.log('');
console.log(`  ${token}`);
console.log('');
console.log(`Cliente: "${record.client_name}" (id ${record.id}), criado em ${record.created_at.toISOString()}`);
console.log('');
console.log('Uso pelo cliente: header "Authorization: Bearer <token>" em toda chamada a /api/*.');

await pool.end();
