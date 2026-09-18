import 'dotenv/config';
import { pool, revokeApiToken } from '../src/db.js';

const id = Number(process.argv[2]);
if (!id) {
  console.error('Uso: npm run token:revoke -- <id>  (veja o id com npm run token:list)');
  process.exit(1);
}

const ok = await revokeApiToken(id);
console.log(ok ? `Token #${id} revogado.` : `Token #${id} não encontrado ou já estava revogado.`);

await pool.end();
