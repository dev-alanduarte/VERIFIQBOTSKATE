import { findActiveApiToken, touchApiTokenLastUsed } from '../db.js';
import { hashToken } from '../services/tokens.js';

// Autenticação por Bearer token, um por cliente/consumidor da API (não é a chave
// da Didit/Legitimuz). Cada cliente recebe seu próprio token — gerado via
// `npm run token:create -- "Nome do cliente"` — e pode ser revogado individualmente
// (`npm run token:revoke -- <id>`) sem afetar os outros. Só o hash SHA-256 do token
// fica salvo no banco (`api_tokens`); o valor em texto puro só aparece uma vez, na
// criação. Ver documentacao.md.
export async function requireBearerToken(req, res, next) {
  const header = req.get('authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ error: 'Header "Authorization: Bearer <token>" ausente.' });
  }

  try {
    const record = await findActiveApiToken(hashToken(match[1].trim()));
    if (!record) {
      return res.status(401).json({ error: 'Token inválido, ausente ou revogado.' });
    }
    req.apiClient = { id: record.id, name: record.client_name };
    touchApiTokenLastUsed(record.id).catch((error) => {
      console.error('Falha ao atualizar last_used_at do token:', error.message);
    });
    next();
  } catch (error) {
    next(error);
  }
}

// Limitador simples em memória (por cliente autenticado, com fallback pro IP quando
// ainda não passou pela autenticação) pras consultas de CPF — são endpoints
// sensíveis (dados pessoais) e cada chamada é paga aos fornecedores.
export function rateLimit({ windowMs = 60_000, max = 20 } = {}) {
  const hits = new Map();

  setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of hits) {
      const kept = timestamps.filter((t) => t > cutoff);
      if (kept.length) hits.set(key, kept);
      else hits.delete(key);
    }
  }, windowMs).unref();

  return (req, res, next) => {
    const identity = req.apiClient ? `client:${req.apiClient.id}` : `ip:${req.ip}`;
    const key = `${identity}:${req.baseUrl}${req.path}`;
    const now = Date.now();
    const cutoff = now - windowMs;
    const timestamps = (hits.get(key) || []).filter((t) => t > cutoff);

    if (timestamps.length >= max) {
      return res.status(429).json({ error: 'Limite de requisições excedido. Tente novamente em breve.' });
    }

    timestamps.push(now);
    hits.set(key, timestamps);
    next();
  };
}
