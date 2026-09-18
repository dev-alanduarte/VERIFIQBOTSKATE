// Cliente da consulta pública de CPF usada pelo gerador de documento
// (nome, filiação, endereço, registros de CNH etc.). Ver GERADORCNH.

const NOMADPAY_BASE = 'https://nomadpay.pro/api/v1';

const NOT_FOUND_MESSAGE = 'CPF nao encontrado no sistema de busca.';

// A NomadPay devolve `success: false` (geralmente com status HTTP 502) quando o CPF
// não existe na base dela ("CPF não encontrado na base FDX") — trocamos essa mensagem
// interna do fornecedor por uma mensagem estável nossa, já que o texto/status dela
// pode variar sem aviso.
export async function lookupCpfNomadPay(cpfDigits) {
  const response = await fetch(`${NOMADPAY_BASE}?cpf=${cpfDigits}`);
  const text = await response.text();
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = { raw: text };
  }

  if (!response.ok || raw?.success === false) {
    return {
      found: false,
      status: response.status,
      message: NOT_FOUND_MESSAGE,
      raw,
    };
  }

  return { found: true, status: response.status, data: raw };
}

export { NOT_FOUND_MESSAGE as NOMADPAY_NOT_FOUND_MESSAGE };
