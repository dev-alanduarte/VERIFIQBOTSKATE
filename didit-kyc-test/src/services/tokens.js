import crypto from 'node:crypto';

// Prefixo só pra reconhecer visualmente um token deste sistema (ex.: em logs ou ao
// revisar configs de um cliente) — não tem função de segurança.
const TOKEN_PREFIX = 'dkyc_';

export function generateToken() {
  return `${TOKEN_PREFIX}${crypto.randomBytes(32).toString('hex')}`;
}

// SHA-256 é suficiente aqui (diferente de senha de usuário): o token já nasce com
// 256 bits de entropia aleatória, então não há dicionário/força-bruta viável a
// proteger contra — o hash existe só pra não guardar o valor em texto puro no banco.
export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}
