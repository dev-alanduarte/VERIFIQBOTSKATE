// Importação do resultado de uma verificação pra base da Nomad
// (POST https://nomadpay.pro/importar). O JSON vai como veio, sem embrulhar;
// a resposta da Nomad volta pro chamador sem alteração (status + corpo).
// Imagens do documento (PNG/JPEG) não entram — só ficha, consultas e Didit.
//
// A key fica só no ambiente (IMPORT_API_KEY) — nunca entra em log nem em resposta.

import { lookupCpfNomadPay } from './nomadpay.js';

export const NOMAD_IMPORT_URL = process.env.NOMAD_IMPORT_URL || 'https://nomadpay.pro/importar';
const TIMEOUT_MS = Number(process.env.NOMAD_IMPORT_TIMEOUT_MS || 30_000);

export function cpfDoPayload(json) {
  const direto = String(json?.resumoCompleto?.cpf || json?.cpf || '').replace(/\D/g, '');
  if (direto.length === 11) return direto;
  const vendor = String(json?.vendorData || '');
  const match = vendor.match(/(\d{11})(?:-\d+)?$/);
  return match ? match[1] : '';
}

function nomeNaConsulta(json) {
  const nomad = json?.resumoCompleto?.consultaCompleta?.nomad;
  return (
    nomad?.data?.data?.pessoa?.dados?.NOME ||
    nomad?.data?.pessoa?.dados?.NOME ||
    null
  );
}

export async function garantirConsultaNoPayload(json) {
  if (nomeNaConsulta(json)) return json;
  const cpf = cpfDoPayload(json);
  let nomad = null;
  if (cpf) {
    const live = await lookupCpfNomadPay(cpf);
    if (live.found) nomad = { found: true, data: live.data };
  }
  if (!nomad) {
    const basic = json?.resumoCompleto?.consultaCompleta?.legitimuz?.data?.basic_data;
    if (basic?.name) {
      nomad = {
        found: true,
        data: {
          success: true,
          data: {
            pessoa: {
              dados: {
                NOME: basic.name,
                NOME_MAE: basic.name_mother,
                NASC: basic.birthdate,
                CPF: cpf,
              },
            },
          },
        },
      };
    }
  }
  if (!nomad) return json;
  const resumo = { ...(json.resumoCompleto || {}) };
  return {
    ...json,
    resumoCompleto: {
      ...resumo,
      consultaCompleta: { ...(resumo.consultaCompleta || {}), nomad },
    },
  };
}

export function tipoDocumentoGerado(json) {
  const bruto = String(json?.tipo || json?.resumoCompleto?.document?.raw_response?.identidadeGerada?.gerado || '').toUpperCase();
  if (bruto === 'RG') return 'RG';
  const didit = json?.resumoCompleto?.document?.raw_response?.id_verification?.document_type;
  if (didit && /identity card|id_card/i.test(String(didit))) return 'RG';
  return 'CNH';
}

function semImagensDoDocumento(json) {
  const { rg, cnh, documento, ...resto } = json;
  void rg;
  void cnh;
  void documento;
  const resumo = resto.resumoCompleto ? { ...resto.resumoCompleto } : null;
  if (resumo) {
    const { arquivos, ...resumoSemArquivos } = resumo;
    void arquivos;
    resto.resumoCompleto = resumoSemArquivos;
  }
  return { ...resto, tipo: tipoDocumentoGerado(json) };
}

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

  const payload = semImagensDoDocumento(await garantirConsultaNoPayload(json));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(NOMAD_IMPORT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': key },
      body: JSON.stringify(payload),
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
