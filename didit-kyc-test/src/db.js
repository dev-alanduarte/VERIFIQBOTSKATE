import pg from 'pg';

const { Pool } = pg;

// DATABASE_URL vazia mantém o pool sem conectar até a primeira query — só falha
// quando algo realmente tentar usar o banco, com um erro claro em vez de crashar
// o processo inteiro no boot (útil pra rodar sem Postgres em dev pontual).
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const SCHEMA = `
-- Histórico de consultas de CPF (auditoria) — uma linha por consulta à base local.
CREATE TABLE IF NOT EXISTS cpf_consultas (
  id SERIAL PRIMARY KEY,
  cpf_digits TEXT NOT NULL,
  source TEXT NOT NULL,
  found BOOLEAN NOT NULL,
  raw_response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cpf_consultas_cpf_idx ON cpf_consultas (cpf_digits);

-- Credenciais dos consumidores da API (Bearer token por cliente). Só o hash SHA-256
-- do token fica salvo — o valor em texto puro só existe uma vez, na hora da criação
-- (scripts/create-token.js), igual ao padrão de API keys da Stripe/GitHub/etc.
CREATE TABLE IF NOT EXISTS api_tokens (
  id SERIAL PRIMARY KEY,
  client_name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);
`;

export async function initSchema() {
  await pool.query(SCHEMA);
}

export async function recordCpfConsulta(cpfDigits, source, found, rawResponse) {
  await pool.query(
    `INSERT INTO cpf_consultas (cpf_digits, source, found, raw_response) VALUES ($1, $2, $3, $4)`,
    [cpfDigits, source, found, rawResponse ? JSON.stringify(rawResponse) : null],
  );
}

export async function createApiToken(clientName, tokenHash) {
  const { rows } = await pool.query(
    `INSERT INTO api_tokens (client_name, token_hash) VALUES ($1, $2)
     RETURNING id, client_name, created_at`,
    [clientName, tokenHash],
  );
  return rows[0];
}

export async function findActiveApiToken(tokenHash) {
  const { rows } = await pool.query(
    `SELECT id, client_name FROM api_tokens WHERE token_hash = $1 AND revoked_at IS NULL`,
    [tokenHash],
  );
  return rows[0] || null;
}

export function touchApiTokenLastUsed(id) {
  return pool.query(`UPDATE api_tokens SET last_used_at = now() WHERE id = $1`, [id]);
}

export async function revokeApiToken(id) {
  const { rowCount } = await pool.query(
    `UPDATE api_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`,
    [id],
  );
  return rowCount > 0;
}

export async function listApiTokens() {
  const { rows } = await pool.query(
    `SELECT id, client_name, created_at, last_used_at, revoked_at
     FROM api_tokens ORDER BY id`,
  );
  return rows;
}
