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
