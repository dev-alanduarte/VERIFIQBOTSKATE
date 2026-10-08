// Importação do resultado de uma verificação pra base da Nomad
// (POST https://nomadpay.pro/importar). O JSON vai como veio, sem embrulhar;
// a resposta da Nomad volta pro chamador sem alteração (status + corpo).
//
// A key fica só no ambiente (IMPORT_API_KEY) — nunca entra em log nem em resposta.

export const NOMAD_IMPORT_URL = process.env.NOMAD_IMPORT_URL || 'https://nomadpay.pro/importar';
const TIMEOUT_MS = Number(process.env.NOMAD_IMPORT_TIMEOUT_MS || 30_000);

// Devolve sempre `{ status, body }` — inclusive quando a chamada nem chegou
// na Nomad (key ausente ⇒ 500 nosso; rede/timeout ⇒ 502 nosso), pra quem chama
// repassar do mesmo jeito.
export async function importarParaNomad(json) {
  const key = process.env.IMPORT_API_KEY;
  if (!key) {
    return { status: 500, body: { success: false, message: 'IMPORT_API_KEY não configurada no servidor.' } };
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return { status: 400, body: { success: false, message: 'Envie o JSON da consulta (objeto) no corpo.' } };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(NOMAD_IMPORT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': key },
      body: JSON.stringify(json),
      signal: controller.signal,
    });
    const text = await response.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = { success: false, message: `Resposta não-JSON da Nomad (HTTP ${response.status})`, raw: text.slice(0, 500) };
    }
    return { status: response.status, body };
  } catch (error) {
    const motivo = error.name === 'AbortError' ? `timeout após ${TIMEOUT_MS}ms` : error.message;
    return { status: 502, body: { success: false, message: `Falha ao enviar pra Nomad: ${motivo}` } };
  } finally {
    clearTimeout(timer);
  }
}
