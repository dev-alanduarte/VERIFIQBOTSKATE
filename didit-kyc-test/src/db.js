import pg from 'pg';
import { buildFichaCadastral } from './services/fichaCadastral.js';

const { Pool } = pg;

// DATABASE_URL vazia mantém o pool sem conectar até a primeira query — só falha
// quando algo realmente tentar usar o banco, com um erro claro em vez de crashar
// o processo inteiro no boot (útil pra rodar sem Postgres em dev pontual).
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ip_attempts (
  cpf_digits TEXT PRIMARY KEY,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TIMESTAMPTZ
);

-- Numera os "lotes" de sessão da Didit por CPF (ver buildVendorData em server.js).
-- Cada vez que a pessoa reinicia o processo do zero (POST /api/sessao — CPF + abrir
-- verificação de email de novo), o batch avança e o vendor_data ganha um sufixo
-- "-N" novo, pra separar cada tentativa completa no dashboard da Didit.
-- document_used/selfie_used travam documento e selfie em UM uso cada por lote —
-- reenviar sem chamar /api/sessao de novo é bloqueado (ver claimDocumentSlot/
-- claimSelfieSlot abaixo); zeram de novo a cada avanço de lote.
CREATE TABLE IF NOT EXISTS didit_sessions (
  cpf_digits TEXT PRIMARY KEY,
  batch INTEGER NOT NULL DEFAULT 1,
  document_used BOOLEAN NOT NULL DEFAULT false,
  selfie_used BOOLEAN NOT NULL DEFAULT false,
  last_session_at TIMESTAMPTZ
);
-- Migrações pra quem já tinha a tabela criada antes desses conceitos existirem.
ALTER TABLE didit_sessions ADD COLUMN IF NOT EXISTS batch INTEGER NOT NULL DEFAULT 1;
ALTER TABLE didit_sessions ADD COLUMN IF NOT EXISTS document_used BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE didit_sessions ADD COLUMN IF NOT EXISTS selfie_used BOOLEAN NOT NULL DEFAULT false;

-- Respostas do questionário da sessão hospedada (workflow "QUESTIONARIO IP":
-- Questionnaire + Device & IP Analysis), gravadas por GET /api/sessao/:id.
-- verified_at só é preenchido quando a sessão dá "Approved" E a resposta é SIM;
-- é essa coluna que findApprovedQuestionnaire consulta PELO CPF (tirado do
-- vendor_data da sessão) pra liberar /api/ip e /api/verificacao.
CREATE TABLE IF NOT EXISTS questionnaire_verifications (
  id SERIAL PRIMARY KEY,
  cpf_digits TEXT NOT NULL,
  session_id TEXT NOT NULL,
  status TEXT,
  answer TEXT,
  verified_at TIMESTAMPTZ,
  raw_response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS questionnaire_verifications_lookup_idx
  ON questionnaire_verifications (cpf_digits, verified_at DESC);

-- Legado (antes do questionário): histórico de confirmação de e-mail. Ninguém
-- grava nem consulta mais; a tabela fica só pelo histórico.
-- Histórico de envios/checagens de código de e-mail — tanto do form custom
-- (POST /v3/email/send|check, sabe o CPF desde o início) quanto da sessão
-- hospedada da página de demo (roda ANTES de "CPF e foto", cpf_digits fica nulo
-- nesse caso). verified_at só é preenchido quando dá "Approved"; é essa coluna
-- que findVerifiedEmail consulta pelo EMAIL (não pelo CPF, que pode não existir
-- ainda) pra liberar /api/ip e /api/verificacao.
CREATE TABLE IF NOT EXISTS email_verifications (
  id SERIAL PRIMARY KEY,
  cpf_digits TEXT,
  email TEXT NOT NULL,
  request_id TEXT,
  status TEXT NOT NULL,
  verified_at TIMESTAMPTZ,
  raw_response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_verifications_lookup_idx
  ON email_verifications (cpf_digits, email, created_at DESC);
-- Migração pra quem já tinha a tabela criada com cpf_digits NOT NULL (versão
-- anterior, antes da sessão hospedada existir sem CPF) — idempotente, não falha
-- se a coluna já for nullable.
ALTER TABLE email_verifications ALTER COLUMN cpf_digits DROP NOT NULL;

-- Histórico de consultas de CPF (auditoria) — uma linha por fornecedor consultado,
-- não por request (uma chamada a /api/consulta grava duas linhas: nomadpay + legitimuz).
CREATE TABLE IF NOT EXISTS cpf_consultas (
  id SERIAL PRIMARY KEY,
  cpf_digits TEXT NOT NULL,
  source TEXT NOT NULL,
  found BOOLEAN NOT NULL,
  raw_response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cpf_consultas_cpf_idx ON cpf_consultas (cpf_digits);

-- Resultado bruto de cada etapa da Didit (ip/document/selfie) por CPF — permite
-- montar, ao final do fluxo, um JSON único com tudo (ver getFullBundle()), sem
-- precisar repetir chamadas pagas aos fornecedores nem carregar estado em memória
-- entre requisições.
CREATE TABLE IF NOT EXISTS verification_steps (
  id SERIAL PRIMARY KEY,
  cpf_digits TEXT NOT NULL,
  vendor_data TEXT,
  step TEXT NOT NULL,
  status TEXT,
  raw_response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verification_steps_cpf_idx ON verification_steps (cpf_digits, step, created_at DESC);

-- Os arquivos em si (documento gerado frente/verso, retrato extraído pela Didit,
-- selfie enviada) — hoje passam só pela memória e são descartados depois de mandar
-- pra Didit. Guardados aqui pra "tudo que foi enviado" poder ser reobtido depois
-- (GET /api/arquivos/:cpf/:kind), sem precisar o cliente re-enviar nada.
CREATE TABLE IF NOT EXISTS verification_files (
  id SERIAL PRIMARY KEY,
  cpf_digits TEXT NOT NULL,
  vendor_data TEXT,
  kind TEXT NOT NULL,
  mime_type TEXT,
  file_data BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verification_files_cpf_idx ON verification_files (cpf_digits, kind, created_at DESC);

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

// Retorna null se a tentativa foi registrada (pode seguir), ou a contagem atual se
// o teto já tinha sido atingido antes desta chamada.
export async function registerIpAttempt(cpfDigits, maxAttempts) {
  const upsert = await pool.query(
    `INSERT INTO ip_attempts (cpf_digits, attempt_count, last_attempt_at)
     VALUES ($1, 1, now())
     ON CONFLICT (cpf_digits) DO UPDATE SET
       attempt_count = ip_attempts.attempt_count + 1,
       last_attempt_at = now()
       WHERE ip_attempts.attempt_count < $2
     RETURNING attempt_count`,
    [cpfDigits, maxAttempts],
  );
  if (upsert.rowCount > 0) return null;

  const { rows } = await pool.query(
    'SELECT attempt_count FROM ip_attempts WHERE cpf_digits = $1',
    [cpfDigits],
  );
  return rows[0] || { attempt_count: maxAttempts };
}

// Chamado só em POST /api/sessao (início de um processo novo — CPF + abrir
// verificação de email) — SEMPRE avança pro próximo número, sem checar limite
// nenhum. É isso que "reiniciar o processo" significa: um vendor_data novo (ver
// buildVendorData em server.js), pra cada tentativa completa aparecer separada no
// dashboard da Didit, sem o CPF nunca ficar bloqueado.
export async function startNewDiditBatch(cpfDigits) {
  const { rows } = await pool.query(
    `INSERT INTO didit_sessions (cpf_digits, batch, document_used, selfie_used, last_session_at)
     VALUES ($1, 1, false, false, now())
     ON CONFLICT (cpf_digits) DO UPDATE SET
       batch = didit_sessions.batch + 1,
       document_used = false,
       selfie_used = false,
       last_session_at = now()
     RETURNING batch`,
    [cpfDigits],
  );
  return rows[0].batch;
}

// Só lê o lote atual (sem avançar) — usado pelos passos de documento/selfie da MESMA
// tentativa, que devem reaproveitar o vendor_data que /api/sessao acabou de abrir,
// não criar um número novo a cada chamada.
export async function getCurrentDiditBatch(cpfDigits) {
  const { rows } = await pool.query('SELECT batch FROM didit_sessions WHERE cpf_digits = $1', [cpfDigits]);
  return rows[0]?.batch || 1;
}

// Trava documento/selfie em UM uso por lote. `started: false` = nenhum
// POST /api/sessao foi chamado ainda pra esse CPF (não existe lote pra usar).
// `alreadyUsed: true` = já tinha um documento/selfie enviado nesse lote — só um
// POST /api/sessao novo (novo lote) libera de novo. Não é atômico a nível de banco
// (SELECT + UPDATE separados), mas suficiente aqui: não é um recurso disputado por
// requisições concorrentes de verdade.
async function claimSlot(cpfDigits, column) {
  const { rows } = await pool.query(
    `SELECT batch, ${column} AS used FROM didit_sessions WHERE cpf_digits = $1`,
    [cpfDigits],
  );
  if (rows.length === 0) return { started: false };
  if (rows[0].used) return { started: true, alreadyUsed: true, batch: rows[0].batch };
  await pool.query(`UPDATE didit_sessions SET ${column} = true WHERE cpf_digits = $1`, [cpfDigits]);
  return { started: true, alreadyUsed: false, batch: rows[0].batch };
}

export function claimDocumentSlot(cpfDigits) {
  return claimSlot(cpfDigits, 'document_used');
}

export function claimSelfieSlot(cpfDigits) {
  return claimSlot(cpfDigits, 'selfie_used');
}

// Devolve o uso do lote quando a Didit recusou a chamada sem processar nada (sem
// crédito, fora do ar, timeout) — senão o CPF ficava preso em *_JA_ENVIADO_NESTE_LOTE
// e precisava de outra sessão paga só pra tentar de novo.
async function releaseSlot(cpfDigits, column) {
  await pool.query(`UPDATE didit_sessions SET ${column} = false WHERE cpf_digits = $1`, [cpfDigits]);
}

export function releaseDocumentSlot(cpfDigits) {
  return releaseSlot(cpfDigits, 'document_used');
}

export function releaseSelfieSlot(cpfDigits) {
  return releaseSlot(cpfDigits, 'selfie_used');
}

// Quem integra faz polling em GET /api/sessao/:id — só grava quando o status ou
// a resposta dessa sessão mudam, em vez de uma linha igual por consulta.
export async function recordQuestionnaireAttempt(cpfDigits, sessionId, status, answer, rawResponse, verified = false) {
  await pool.query(
    `INSERT INTO questionnaire_verifications (cpf_digits, session_id, status, answer, verified_at, raw_response)
     SELECT $1, $2, $3, $4, $5, $6
     WHERE NOT EXISTS (
       SELECT 1 FROM questionnaire_verifications
       WHERE session_id = $2 AND status IS NOT DISTINCT FROM $3 AND answer IS NOT DISTINCT FROM $4
     )`,
    [cpfDigits, sessionId, status, answer, verified ? new Date() : null, rawResponse ? JSON.stringify(rawResponse) : null],
  );
}

// Usada por /api/ip e /api/verificacao: precisa de um questionário "Approved" com
// resposta SIM pra esse CPF, feito há no máximo `maxAgeMinutes`.
export async function findApprovedQuestionnaire(cpfDigits, maxAgeMinutes) {
  const { rows } = await pool.query(
    `SELECT verified_at FROM questionnaire_verifications
     WHERE cpf_digits = $1 AND verified_at > now() - ($2 || ' minutes')::interval
     ORDER BY verified_at DESC LIMIT 1`,
    [cpfDigits, maxAgeMinutes],
  );
  return rows[0] || null;
}

export async function recordCpfConsulta(cpfDigits, source, found, rawResponse) {
  await pool.query(
    `INSERT INTO cpf_consultas (cpf_digits, source, found, raw_response) VALUES ($1, $2, $3, $4)`,
    [cpfDigits, source, found, rawResponse ? JSON.stringify(rawResponse) : null],
  );
}

// Usada por POST /api/sessao pra exigir "GET /api/cpf?cpf=..." antes: sem isso, o
// nome da pessoa não existe ainda quando a sessão hospedada é criada, e ela
// aparece sem nome no dashboard da Didit.
export async function findRecentCpfConsulta(cpfDigits, source, maxAgeMinutes) {
  const { rows } = await pool.query(
    `SELECT found, raw_response FROM cpf_consultas
     WHERE cpf_digits = $1 AND source = $2
       AND created_at > now() - ($3 || ' minutes')::interval
     ORDER BY created_at DESC LIMIT 1`,
    [cpfDigits, source, maxAgeMinutes],
  );
  if (!rows[0]) return null;
  return { found: rows[0].found, data: rows[0].raw_response };
}

async function getLatestCpfConsulta(cpfDigits, source) {
  const { rows } = await pool.query(
    `SELECT found, raw_response FROM cpf_consultas
     WHERE cpf_digits = $1 AND source = $2
     ORDER BY found DESC, created_at DESC LIMIT 1`,
    [cpfDigits, source],
  );
  if (!rows[0]) return null;
  return { found: rows[0].found, data: rows[0].raw_response };
}

export async function recordVerificationStep(cpfDigits, vendorData, step, status, rawResponse) {
  await pool.query(
    `INSERT INTO verification_steps (cpf_digits, vendor_data, step, status, raw_response)
     VALUES ($1, $2, $3, $4, $5)`,
    [cpfDigits, vendorData, step, status, rawResponse ? JSON.stringify(rawResponse) : null],
  );
}

async function getLatestVerificationStep(cpfDigits, step) {
  const { rows } = await pool.query(
    `SELECT status, raw_response, created_at FROM verification_steps
     WHERE cpf_digits = $1 AND step = $2
     ORDER BY created_at DESC LIMIT 1`,
    [cpfDigits, step],
  );
  return rows[0] || null;
}

export async function recordVerificationFile(cpfDigits, vendorData, kind, mimeType, buffer) {
  await pool.query(
    `INSERT INTO verification_files (cpf_digits, vendor_data, kind, mime_type, file_data)
     VALUES ($1, $2, $3, $4, $5)`,
    [cpfDigits, vendorData, kind, mimeType, buffer],
  );
}

export async function getLatestVerificationFile(cpfDigits, kind) {
  const { rows } = await pool.query(
    `SELECT mime_type, file_data FROM verification_files
     WHERE cpf_digits = $1 AND kind = $2
     ORDER BY created_at DESC LIMIT 1`,
    [cpfDigits, kind],
  );
  return rows[0] || null;
}

// Um por "kind" (document_front, document_back, document_portrait, selfie) — o mais
// recente de cada, sem carregar o conteúdo binário (só pra saber quais existem e
// montar as URLs em getFullBundle).
async function listLatestVerificationFileKinds(cpfDigits) {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (kind) kind FROM verification_files
     WHERE cpf_digits = $1 ORDER BY kind, created_at DESC`,
    [cpfDigits],
  );
  return rows.map((r) => r.kind);
}

// Sem critério de negócio — só marca de qual das duas consultas (CPF/NomadPay ou
// KYC/Legitimuz) o resumo "poderia" ter vindo, sorteado a cada montagem do bundle.
function pickDocumentoProcedencia() {
  return Math.random() < 0.5 ? 'CPF' : 'KYC';
}

// A NomadPay usa mais de um placeholder pra "campo vazio" ("SEM RESULTADO" nos
// dados cadastrais, "SEM INFORMAÇÃO" — às vezes com o acento mal codificado tipo
// "SEM INFORMAÃÃO" — em alguns endereços novos/mal geocodificados). Em vez de
// comparar string exata (que só pega "SEM RESULTADO"), trata qualquer valor que
// comece com "SEM " como ausente.
function temValorReal(valor) {
  return Boolean(valor) && !/^sem\s/i.test(valor.trim());
}

// "nome.sobrenome1234@gmail.com" — só pra preencher um campo de contato fake a
// partir do nome real, sem acento/espaço/maiúscula e com 4 dígitos aleatórios
// pra não colidir entre pessoas com o mesmo primeiro/último nome.
function slugifyNamePart(part) {
  return part
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z]/g, '')
    .toLowerCase();
}

function generateRandomEmail(nomeCompleto) {
  const partes = (nomeCompleto || '')
    .split(/\s+/)
    .map(slugifyNamePart)
    .filter(Boolean);
  if (partes.length === 0) return null;

  const primeiro = partes[0];
  const ultimo = partes[partes.length - 1];
  const digitos = String(Math.floor(1000 + Math.random() * 9000));
  const dominio = Math.random() < 0.5 ? 'gmail.com' : 'hotmail.com';

  return `${primeiro}.${ultimo}${digitos}@${dominio}`;
}

// Prefere um e-mail real da pessoa (NomadPay primeiro, depois Legitimuz) antes de
// cair pro fabricado em generateRandomEmail(). Na NomadPay, `pessoa.emails[]` pode
// ter mais de um — usa o de menor PRIORIDADE (1 = principal); na Legitimuz só
// existe o de `income_data.email`.
function pickEmailReal(nomad, legitimuz) {
  const nomadEmails = nomad?.data?.data?.pessoa?.emails;
  if (Array.isArray(nomadEmails) && nomadEmails.length > 0) {
    const ordenados = [...nomadEmails].sort((a, b) => {
      const pa = Number(a.PRIORIDADE);
      const pb = Number(b.PRIORIDADE);
      return (Number.isFinite(pa) ? pa : Infinity) - (Number.isFinite(pb) ? pb : Infinity);
    });
    const achado = ordenados.find((e) => temValorReal(e.EMAIL));
    if (achado) return achado.EMAIL;
  }

  const legitimuzEmail = legitimuz?.data?.income_data?.email;
  if (temValorReal(legitimuzEmail)) return legitimuzEmail;

  return null;
}

// Junta tudo que já se sabe sobre um CPF: as duas consultas cadastrais (NomadPay +
// Legitimuz), o resultado mais recente de cada etapa da Didit (ip/document/selfie)
// e links pra reobter os arquivos enviados/gerados (documento, retrato, selfie).
// Usado pelo /api/selfie no final do fluxo, e reaproveitável por qualquer endpoint
// que precise do "resumo completo" sem pagar de novo por chamadas já feitas.
export async function getFullBundle(cpfDigits) {
  const [nomad, legitimuz, ip, document, selfie, fileKinds] = await Promise.all([
    getLatestCpfConsulta(cpfDigits, 'nomadpay'),
    getLatestCpfConsulta(cpfDigits, 'legitimuz'),
    getLatestVerificationStep(cpfDigits, 'ip'),
    getLatestVerificationStep(cpfDigits, 'document'),
    getLatestVerificationStep(cpfDigits, 'selfie'),
    listLatestVerificationFileKinds(cpfDigits),
  ]);

  const arquivos = {};
  for (const kind of fileKinds) arquivos[kind] = `/api/arquivos/${cpfDigits}/${kind}`;

  // Mesmo endereço (o primeiro da NomadPay) já usado por buildDocumentData() pra
  // preencher "naturalidade" no documento gerado — ver src/services/documentGenerator.js.
  const endereco = nomad?.data?.data?.pessoa?.enderecos?.[0];
  const nome = nomad?.data?.data?.pessoa?.dados?.NOME;

  // Número/órgão/UF/emissão que realmente foram desenhados no documento gerado
  // (dado real da NomadPay ou sorteado, quando "SEM RESULTADO") — gravado junto
  // da etapa "document" em performDocumentVerification, ver server.js.
  const identidadeGerada = document?.raw_response?.identidadeGerada;

  const emailReal = pickEmailReal(nomad, legitimuz);
  const emailSecundario = emailReal || generateRandomEmail(nome);
  // Ficha completa pra abertura de conta — todo campo preenchido (gerado quando
  // nenhuma consulta trouxe), com `fornecedorDeclarou` marcando a proveniência.
  const fichaCadastral = buildFichaCadastral(cpfDigits, {
    nomad, legitimuz, identidadeGerada, email: emailSecundario, emailReal: Boolean(emailReal),
  });

  return {
    cpf: cpfDigits,
    consultaCompleta: { nomad, legitimuz },
    NaturalidadeUF: endereco?.UF || null,
    NaturalidadeCidade: endereco?.CIDADE || null,
    DocumentoProcedencia: pickDocumentoProcedencia(),
    Complemento: temValorReal(endereco?.LOGR_COMPLEMENTO) ? endereco.LOGR_COMPLEMENTO : 'S/C',
    // E-mail real (NomadPay, senão Legitimuz) quando existir; só fabrica um a
    // partir do nome se nenhuma das duas tiver e-mail da pessoa.
    emailSecundario,
    // Tipo do documento descrito pelos quatro campos abaixo — é sempre o RG
    // impresso (numa CNH, a linha "doc. identidade / órgão emissor / UF"), e
    // não o `tipo` da resposta (que diz qual documento foi gerado: CNH ou RG).
    DocumentoTipo: identidadeGerada ? 'RG' : null,
    DocumentoNumero: identidadeGerada?.numero || null,
    DocumentoOrgao: identidadeGerada?.orgao || null,
    DocumentoUF: identidadeGerada?.uf || null,
    DocumentoEmissao: identidadeGerada?.emissao || null,
    DocumentoNaturalidade: identidadeGerada?.naturalidade || null,
    fichaCadastral,
    ip,
    document,
    selfie,
    arquivos,
  };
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
