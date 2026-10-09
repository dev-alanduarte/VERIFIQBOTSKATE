// Cliente da consulta pública de CPF usada pelo gerador de documento
// (nome, filiação, endereço, registros de CNH etc.). Ver GERADORCNH.

const NOMADPAY_BASE = 'https://nomadpay.pro/api/v1';

const NOT_FOUND_MESSAGE = 'CPF nao encontrado no sistema de busca.';

// A NomadPay devolve `success: false` (geralmente com status HTTP 502) tanto quando
// o CPF não existe na base dela ("CPF não encontrado na base FDX") quanto quando ELA
// falha tecnicamente (ex.: "timeout na consulta FDX") — os dois casos têm o mesmo
// formato, só a mensagem muda. Distinguimos pelo texto pra saber quando vale tentar
// a Legitimuz como alternativa (falha técnica) e quando é mesmo "não encontrado".
const NOT_FOUND_PATTERN = /n[aã]o encontrad[oa]/i;

function timeoutMs() {
  return Number(process.env.NOMADPAY_TIMEOUT_MS || 8000);
}

export async function lookupCpfNomadPay(cpfDigits) {
  const ms = timeoutMs();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  let response;
  try {
    response = await fetch(`${NOMADPAY_BASE}?cpf=${cpfDigits}`, { signal: controller.signal });
  } catch (error) {
    const aborted = error.name === 'AbortError';
    return {
      found: false,
      technicalError: true,
      message: aborted ? `timeout na NomadPay após ${ms}ms` : error.message,
    };
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text();
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = { raw: text };
  }

  if (!response.ok || raw?.success === false) {
    const isNotFound = typeof raw?.message === 'string' && NOT_FOUND_PATTERN.test(raw.message);
    return {
      found: false,
      technicalError: !isNotFound,
      status: response.status,
      message: isNotFound ? NOT_FOUND_MESSAGE : (raw?.message || 'Falha ao consultar a NomadPay.'),
      raw,
    };
  }

  return { found: true, status: response.status, data: raw };
}

export { NOT_FOUND_MESSAGE as NOMADPAY_NOT_FOUND_MESSAGE };
