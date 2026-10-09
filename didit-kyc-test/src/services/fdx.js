// Consulta direta na FDX (a mesma base que a NomadPay usa por baixo).
// Quando a Nomad devolve "timeout na consulta FDX", tentamos aqui com teto
// curto pra não segurar o /api/cpf.

const DEFAULT_URL = 'https://api.fdxapis.us/api.php';
const NOT_FOUND_PATTERN = /n[aã]o encontrad[oa]/i;

function timeoutMs() {
  return Number(process.env.FDX_TIMEOUT_MS || 8000);
}

function campo(obj, ...keys) {
  if (!obj || typeof obj !== 'object') return '';
  const lower = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k.toLowerCase(), v]));
  for (const key of keys) {
    const value = obj[key] ?? lower[key.toLowerCase()];
    if (value != null && String(value).trim() && !/^sem\s/i.test(String(value).trim())) {
      return String(value).trim();
    }
  }
  return '';
}

function flattenDados(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const candidates = [
    raw.dados, raw.DADOS, raw.data?.dados, raw.data?.DADOS,
    raw.data?.pessoa?.dados, raw.pessoa?.dados, raw.result, raw.resultado,
  ];
  for (const candidate of candidates) {
    if (candidate && typeof candidate === 'object' && (campo(candidate, 'NOME', 'nome', 'name'))) {
      return candidate;
    }
  }
  if (campo(raw, 'NOME', 'nome', 'name')) return raw;
  return {};
}

export function mapFdxToNomadShape(cpfDigits, raw) {
  const d = flattenDados(raw);
  const nome = campo(d, 'NOME', 'nome', 'name');
  if (!nome) return null;
  const nasc = campo(d, 'NASC', 'nasc', 'nascimento', 'data_nascimento', 'DT_NASC');
  return {
    success: true,
    fromFdxFallback: true,
    data: {
      pessoa: {
        dados: {
          NOME: nome,
          NOME_MAE: campo(d, 'NOME_MAE', 'nome_mae', 'mae', 'name_mother') || undefined,
          NOME_PAI: campo(d, 'NOME_PAI', 'nome_pai', 'pai') || undefined,
          NASC: nasc || undefined,
          CPF: campo(d, 'CPF', 'cpf') || cpfDigits,
          RG: campo(d, 'RG', 'rg') || undefined,
          SEXO: campo(d, 'SEXO', 'sexo', 'genero') || undefined,
        },
      },
    },
  };
}

export async function lookupCpfFdx(cpfDigits) {
  const token = process.env.FDX_API_TOKEN;
  if (!token) {
    return { found: false, technicalError: true, skipped: true, message: 'FDX_API_TOKEN não configurada.' };
  }

  const base = (process.env.FDX_API_URL || DEFAULT_URL).replace(/\/$/, '');
  const url = `${base}?token=${encodeURIComponent(token)}&cpf_simples=${cpfDigits}`;
  const ms = timeoutMs();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);

  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    const text = await response.text();
    let raw;
    try {
      raw = JSON.parse(text);
    } catch {
      return {
        found: false,
        technicalError: true,
        status: response.status,
        message: 'Resposta não-JSON da FDX.',
        raw: { raw: text.slice(0, 300) },
      };
    }

    const mapped = mapFdxToNomadShape(cpfDigits, raw);
    if (mapped) return { found: true, status: response.status, data: mapped, raw };

    const msg = String(raw?.message || raw?.msg || raw?.erro || '');
    const isNotFound = NOT_FOUND_PATTERN.test(msg) || response.status === 404;
    return {
      found: false,
      technicalError: !isNotFound,
      status: response.status,
      message: isNotFound ? 'CPF nao encontrado no sistema de busca.' : (msg || 'FDX sem dados cadastrais.'),
      raw,
    };
  } catch (error) {
    const aborted = error.name === 'AbortError';
    return {
      found: false,
      technicalError: true,
      message: aborted ? `timeout na FDX após ${ms}ms` : error.message,
    };
  } finally {
    clearTimeout(timer);
  }
}
