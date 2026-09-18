// Cliente da Legitimuz (KYC/AML por CPF): dados cadastrais, PEP, sanções, mandados
// de prisão, renda presumida, processos e vínculo com apostas.

const LEGITIMUZ_BASE = 'https://api-legitcheck.legitimuz.com';

const NOT_FOUND_MESSAGE = 'CPF nao encontrado no sistema de busca.';

const DEFAULT_DATASETS = [
  'basic_data',
  'kyc_pep',
  'kyc_sanctions',
  'kyc_arrest_warrants',
  'income_data',
  'processes_data',
  'bet_info',
];

function formatCpf(cpfDigits) {
  return cpfDigits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
}

export async function checkCpfLegitimuz(cpfDigits, { datasets = DEFAULT_DATASETS } = {}) {
  const apiKey = process.env.LEGITIMUZ_API_KEY;
  if (!apiKey) {
    const error = new Error('LEGITIMUZ_API_KEY não configurada.');
    error.status = 500;
    throw error;
  }

  const response = await fetch(`${LEGITIMUZ_BASE}/check/cpf`, {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ document: formatCpf(cpfDigits), datasets }),
  });

  const text = await response.text();
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = { raw: text };
  }

  // O "titular falecido" e demais status inválidos ainda vêm com basic_data
  // preenchido pela Legitimuz — só tratamos como "não encontrado" quando a
  // própria chamada falha (documento sem nenhum registro na base).
  const isDeceased = raw?.basic_data?.is_deceased === true;
  if (!response.ok) {
    return { found: false, status: response.status, message: NOT_FOUND_MESSAGE, raw };
  }

  return { found: true, status: response.status, data: raw, isDeceased };
}

export { NOT_FOUND_MESSAGE as LEGITIMUZ_NOT_FOUND_MESSAGE, DEFAULT_DATASETS };
