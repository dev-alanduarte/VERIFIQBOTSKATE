import 'dotenv/config';
import { pool, initSchema, listApiTokens } from '../src/db.js';

await initSchema();
const tokens = await listApiTokens();

if (tokens.length === 0) {
  console.log('Nenhum token cadastrado ainda. Crie um com: npm run token:create -- "Nome do cliente"');
} else {
  for (const t of tokens) {
    const status = t.revoked_at ? `REVOGADO em ${t.revoked_at.toISOString()}` : 'ativo';
    const lastUsed = t.last_used_at ? t.last_used_at.toISOString() : 'nunca usado';
    console.log(`#${t.id}\t"${t.client_name}"\tcriado ${t.created_at.toISOString()}\túltimo uso: ${lastUsed}\t${status}`);
  }
}

await pool.end();
