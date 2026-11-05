import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';

import {
  initSchema, registerIpAttempt, startNewDiditBatch, getCurrentDiditBatch,
  claimDocumentSlot, claimSelfieSlot, releaseDocumentSlot, releaseSelfieSlot,
  recordCpfConsulta, recordVerificationStep, recordVerificationFile,
  getLatestVerificationFile, getFullBundle, listApiTokens,
  recordQuestionnaireAttempt, findApprovedQuestionnaire, findRecentCpfConsulta,
} from './src/db.js';
import { lookupCpfNomadPay } from './src/services/nomadpay.js';
import { lookupCpfFdx } from './src/services/fdx.js';
import { checkCpfLegitimuz } from './src/services/legitimuz.js';
import { evaluateCpfCompliance } from './src/services/compliance.js';
import { generateDocumentoImages } from './src/services/documentGenerator.js';
import { requireBearerToken, rateLimit } from './src/middleware/auth.js';
import { importarParaNomad } from './src/services/nomadImport.js';
import {
  gerarRosto, cadastroParaRosto, RostoValidationError, PASTA_ROSTOS,
} from './src/services/rostoGenerator.js';
import { gerarSelfieDeBuffer } from './GERARSELFIE/gerar.js';

const app = express();
const port = Number(process.env.PORT || 3000);
const apiKey = process.env.DIDIT_API_KEY;
const diditBase = 'https://verification.didit.me/v3';
// workflow_id de um workflow no Console da Didit com "Questionnaire" + "Device &
// IP Analysis" habilitados (os dois no MESMO workflow — uma sessão só cobre ambos).
// Hoje: "QUESTIONARIO IP" (c06112c6-…), pergunta única "Deseja iniciar a criação
// dessa conta filha?" SIM/NÃO.
// Usado exclusivamente pela página de demo (public/), como primeira etapa do
// ciclo — o /api/ip "clássico" (ip/risk/, chamado por /api/verificacao e pela
// própria página de demo depois) continua existindo e funcionando igual.
const onboardingWorkflowId = process.env.DIDIT_IP_WORKFLOW_ID;

// Política de duplicidade facial (Face Search). Configurável via .env — não são
// valores universais, ajuste conforme o apetite a risco do produto.
const FACE_DUPLICATE_BLOCK_THRESHOLD = Number(process.env.FACE_DUPLICATE_BLOCK_THRESHOLD || 95);
const FACE_DUPLICATE_REVIEW_THRESHOLD = Number(process.env.FACE_DUPLICATE_REVIEW_THRESHOLD || 90);

// Validade do questionário já respondido com SIM (sessão hospedada, GET
// /api/sessao/:id com "Approved") — esse é o prazo que /api/ip e /api/verificacao
// aceitam sem exigir nova sessão. Aceita o nome antigo da variável por compatibilidade.
const QUESTIONARIO_MAX_AGE_MINUTES = Number(
  process.env.QUESTIONARIO_MAX_AGE_MINUTES || process.env.EMAIL_VERIFICATION_MAX_AGE_MINUTES || 30,
);
// value da opção "SIM" no questionário (a decisão da Didit devolve só o value e
// o rótulo em inglês, "Option 1" — o rótulo pt-BR não vem).
const QUESTIONARIO_RESPOSTA_SIM = process.env.QUESTIONARIO_RESPOSTA_SIM || 'value_1';
// Idioma da tela hospedada da Didit (prefixo na URL devolvida por POST /api/sessao).
const DIDIT_SESSION_LANGUAGE = process.env.DIDIT_SESSION_LANGUAGE || 'pt-BR';
// Janela de validade da consulta de CPF exigida antes de POST /api/sessao — sem
// isso o nome não existe ainda quando a sessão é criada na Didit.
const CPF_CONSULTA_MAX_AGE_MINUTES = Number(process.env.CPF_CONSULTA_MAX_AGE_MINUTES || 30);

// Teto de tentativas de checagem de IP por CPF — sem isso, a pessoa podia clicar em
// "Enviar" quantas vezes quisesse (cada clique é uma chamada paga a ip/risk/) até o
// status vir "Approved". Configurável via .env.
const IP_CHECK_MAX_ATTEMPTS = Number(process.env.IP_CHECK_MAX_ATTEMPTS || 4);

if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 2 },
});

// Demonstração: mantém o retrato do documento apenas na memória — usado só pelo
// fluxo em etapas (/api/document + /api/selfie em requests separados). O fluxo de
// uma chamada só (/api/verificacao) não passa por aqui: o retrato fica só na
// variável local da própria requisição, do início ao fim.
const sessions = new Map();

app.use(express.json());

// Página de demo (public/) — desligada por padrão. Não é o que deixa a API lenta
// (isso é timeout FDX/Nomad), mas em produção só os /api/* importam.
const serveFrontend = process.env.SERVE_FRONTEND === 'true';
if (serveFrontend) {
  app.get(['/', '/index.html'], (_req, res) => {
    const html = fs.readFileSync(path.join(process.cwd(), 'public', 'index.html'), 'utf-8');
    const withToken = html.replace(
      '</head>',
      `<script>window.API_TOKEN = ${JSON.stringify(process.env.DEMO_API_TOKEN || '')};</script>\n</head>`,
    );
    res.type('html').send(withToken);
  });
  app.use(express.static('public'));
  app.use('/cnhconfig', express.static(path.join(process.cwd(), 'GERADORCNH', 'public', 'cnhconfig')));
  app.use('/rostos', express.static(PASTA_ROSTOS));
}

function requireApiKey(_req, res, next) {
  if (!apiKey) return res.status(500).json({ error: 'DIDIT_API_KEY não configurada.' });
  next();
}

const cpfLookupRateLimit = rateLimit({ windowMs: 60_000, max: Number(process.env.CPF_LOOKUP_RATE_MAX || 0) || 10_000 });

// A "conta" nesta demo é a pessoa sendo verificada (o CPF), não o navegador de quem
// está testando — daí vendor_data vir de nome+CPF em vez de uma sessão de cookie:
// testar CPFs diferentes na mesma aba não deve cair todo mundo na mesma "conta".
//
// 🔐 Numa aplicação com login de verdade, troque por `req.user.id` (ou equivalente)
// se "conta" passar a significar o usuário autenticado, e não o CPF em análise.
function slugify(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

// `batch` (ver startNewDiditBatch em src/db.js) numera cada "processo" completo
// reiniciado do zero pro mesmo CPF — 1 é o vendor_data "normal" (sem sufixo), 2+
// ganha "-N". O CPF nunca fica travado: cada reinício simplesmente usa outro número.
function buildVendorData(nome, cpfDigits, batch = 1) {
  const slug = slugify(nome) || 'sem-nome';
  if (!cpfDigits) return slug;
  return batch > 1 ? `${slug}-${cpfDigits}-${batch}` : `${slug}-${cpfDigits}`;
}

// vendor_data sempre termina em "-<cpf>" ou "-<cpf>-<lote>" (ver buildVendorData
// acima) — extrai o CPF pra reconhecer "é a mesma pessoa" entre lotes diferentes,
// em vez de exigir vendor_data IDÊNTICO (que muda quando o lote avança). Usado nas
// checagens de duplicidade de rosto/documento, pra não achar que um reenvio
// legítimo do mesmo CPF (só que no lote seguinte) é uma conta fraudulenta diferente.
function vendorDataCpf(vendorDataStr) {
  const match = /-(\d{11})(?:-\d+)?$/.exec(vendorDataStr || '');
  return match ? match[1] : null;
}

function isoDateToBr(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : undefined;
}

// Molda o `basic_data` da Legitimuz no mesmo formato que buildDocumentData() espera
// da NomadPay (ver src/services/documentGenerator.js) — só com o que a Legitimuz
// realmente tem (nome, mãe, nascimento). RG, endereço e CNH ficam de fora de
// propósito: sem dado confiável pra eles, buildDocumentData já sorteia valores
// aleatórios sozinho (mesmo comportamento de quando a NomadPay não tem esses campos).
function buildNomadShapeFromLegitimuz(cpfDigits, legitimuzData) {
  const basic = legitimuzData?.basic_data || {};
  return {
    success: true,
    fromLegitimuzFallback: true,
    data: {
      pessoa: {
        dados: {
          NOME: basic.name || undefined,
          NOME_MAE: basic.name_mother || undefined,
          NASC: isoDateToBr(basic.birthdate),
          CPF: cpfDigits,
        },
      },
    },
  };
}

// Consulta o CPF na NomadPay e, só quando ela falha TECNICAMENTE (timeout, 5xx —
// não quando o CPF genuinamente não existe na base dela), tenta a Legitimuz como
// fonte alternativa antes de desistir. Centraliza essa regra (e a persistência das
// duas consultas) pra não duplicar em /api/cpf e /api/verificacao.
async function resolveCpfData(cpfDigits) {
  const fdxPromise = process.env.FDX_API_TOKEN
    ? lookupCpfFdx(cpfDigits)
    : Promise.resolve(null);
  const [nomadResult, fdxResult] = await Promise.all([lookupCpfNomadPay(cpfDigits), fdxPromise]);

  recordCpfConsulta(cpfDigits, 'nomadpay', nomadResult.found, nomadResult.found ? nomadResult.data : nomadResult.raw)
    .catch((error) => console.error('Falha ao registrar consulta de CPF (nomadpay):', error.message));

  if (nomadResult.found) {
    return { nomadResult, legitimuzResult: null };
  }

  if (fdxResult) {
    recordCpfConsulta(cpfDigits, 'fdx', fdxResult.found, fdxResult.found ? fdxResult.data : fdxResult.raw)
      .catch((error) => console.error('Falha ao registrar consulta de CPF (fdx):', error.message));
  }

  if (fdxResult?.found) {
    recordCpfConsulta(cpfDigits, 'nomadpay', true, fdxResult.data)
      .catch((error) => console.error('Falha ao registrar fallback FDX como nomadpay:', error.message));
    return {
      nomadResult: { found: true, status: 200, data: fdxResult.data, fromFdxFallback: true },
      legitimuzResult: null,
    };
  }

  if (!nomadResult.technicalError || !process.env.LEGITIMUZ_API_KEY) {
    return { nomadResult, legitimuzResult: null };
  }

  let legitimuzResult;
  try {
    legitimuzResult = await checkCpfLegitimuz(cpfDigits);
  } catch (error) {
    console.error('Falha ao consultar Legitimuz como fallback da NomadPay:', error.message);
    return { nomadResult, legitimuzResult: null };
  }

  recordCpfConsulta(cpfDigits, 'legitimuz', legitimuzResult.found, legitimuzResult.found ? legitimuzResult.data : legitimuzResult.raw)
    .catch((error) => console.error('Falha ao registrar consulta de CPF (legitimuz):', error.message));

  if (!legitimuzResult.found) {
    return { nomadResult, legitimuzResult };
  }

  const fallbackData = buildNomadShapeFromLegitimuz(cpfDigits, legitimuzResult.data);
  recordCpfConsulta(cpfDigits, 'nomadpay', true, fallbackData)
    .catch((error) => console.error('Falha ao registrar fallback Legitimuz como nomadpay:', error.message));
  return {
    nomadResult: { found: true, status: 200, data: fallbackData, fromLegitimuzFallback: true },
    legitimuzResult,
  };
}

function diditHeaders(extra = {}) {
  return { 'x-api-key': apiKey, ...extra };
}

// `metadata` (ao contrário de vendor_data, que a Didit documenta como um ID opaco
// — não um nome legível) é um objeto JSON livre, ecoado nas respostas/webhooks E
// exibido no dashboard da Didit. É como o nome da pessoa aparece lá em vez de só
// o vendor_data (ex.: "demo-user-b28f450c-...").
function appendMetadata(form, nome) {
  if (nome) form.append('metadata', JSON.stringify({ nome }));
}

// Só pra downloads simples (GET, sem efeito colateral — ex.: baixar o retrato do
// S3 da Didit) — NÃO usar pra chamadas que criam sessão na Didit (id-verification,
// passive-liveness, face-match), essas não são seguras de repetir sem mais cuidado
// e já custaram a sessão na primeira tentativa mesmo se a chamada em si falhar.
async function fetchWithRetry(url, attempts = 3, delayMs = 800) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw lastError;
}

async function parseDiditResponse(response) {
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  if (!response.ok) {
    const error = new Error(`Didit respondeu HTTP ${response.status}`);
    error.status = response.status;
    error.details = body;
    throw error;
  }
  return body;
}

// O aviso de duplicidade do id-verification (ver performDocumentVerification) só
// diz "esse rosto já apareceu na sessão X" — não diz se X é a MESMA conta (a
// própria pessoa reenviando o documento) ou uma conta diferente (fraude de
// verdade). GET /session/:id/decision/ funciona pra qualquer sessão da Didit, não
// só as hospedadas — usamos aqui só pra descobrir o vendor_data de X. Falha ou
// vendor_data ausente → null, e quem chama trata como "não deu pra confirmar",
// bloqueando por segurança (mesma postura conservadora de antes).
async function fetchDiditSessionVendorData(sessionId) {
  try {
    const response = await fetch(`${diditBase}/session/${sessionId}/decision/`, { headers: diditHeaders() });
    if (!response.ok) return null;
    const decision = await response.json();
    return decision.vendor_data || null;
  } catch (error) {
    console.error('Falha ao consultar vendor_data da sessão duplicada:', error.message);
    return null;
  }
}

// Em produção (atrás de um proxy reverso — nginx, Cloudflare etc.) o IP real do
// visitante só vem correto se: (1) TEST_IP estiver vazio no .env, (2) TRUST_PROXY=true
// e (3) o proxy realmente repassar o IP original (nginx faz isso com
// `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`). Ver DEPLOY.md.
function getObservedIp(req) {
  const testIp = process.env.TEST_IP?.trim();
  if (testIp) return testIp;
  // Cloudflare manda o IP real do visitante nesse header, mais confiável que somar
  // hops de X-Forwarded-For quando tem CDN na frente do proxy reverso.
  const cfIp = req.headers['cf-connecting-ip'];
  if (cfIp) return String(cfIp).trim();
  return req.ip?.replace(/^::ffff:/, '');
}

function parseCpfParam(req, res) {
  const cpfDigits = String(req.query.cpf || '').replace(/\D/g, '');
  if (cpfDigits.length !== 11) {
    res.status(400).json({ error: 'CPF inválido.' });
    return null;
  }
  return cpfDigits;
}

// ===================== Etapas reutilizáveis =====================
// As três funções abaixo (performIpCheck, performDocumentVerification,
// performSelfieVerification) contêm a lógica de negócio de /api/ip, /api/document
// e /api/selfie — usadas tanto pelos próprios endpoints (fluxo em etapas) quanto
// por /api/verificacao (fluxo de uma chamada só), pra não duplicar regra (limites,
// bloqueios de duplicidade etc.) em dois lugares.

async function performIpCheck(req, { nome, cpfDigits }) {
  const ipAddress = getObservedIp(req);
  if (!ipAddress || ipAddress === '::1' || ipAddress === '127.0.0.1') {
    return {
      blocked: true, httpStatus: 400,
      body: { error: 'IP local não pode ser analisado. Configure TEST_IP no .env durante o teste local.' },
    };
  }

  // Bloqueia ANTES de chamar a Didit — cada tentativa é uma chamada paga a
  // ip/risk/, não dá pra deixar clicar em "Enviar" infinitas vezes até aprovar.
  // Validações puramente locais (acima) não contam como tentativa.
  const attemptLimitReached = await registerIpAttempt(cpfDigits, IP_CHECK_MAX_ATTEMPTS);
  if (attemptLimitReached) {
    return {
      blocked: true, httpStatus: 429,
      body: {
        status: 'blocked',
        reason: 'IP_CHECK_ATTEMPTS_EXCEEDED',
        message: `Limite de ${IP_CHECK_MAX_ATTEMPTS} tentativas de verificação de IP atingido para este CPF.`,
        attempts: attemptLimitReached.attempt_count,
      },
    };
  }

  const vendorData = buildVendorData(nome, cpfDigits);

  const response = await fetch(`${diditBase}/ip/risk/`, {
    method: 'POST',
    headers: diditHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      ip_address: ipAddress,
      claimed_country: req.body.claimedCountry || undefined,
      user_agent: req.get('user-agent'),
      vendor_data: vendorData,
      metadata: nome ? { nome } : undefined,
    }),
  });
  const result = await parseDiditResponse(response);

  recordVerificationStep(cpfDigits, vendorData, 'ip', result.status, { ipAddress, result }).catch((error) => {
    console.error('Falha ao registrar etapa de verificação (ip):', error.message);
  });

  return { blocked: false, httpStatus: 200, vendorData, ipAddress, body: { vendorData, ipAddress, result } };
}

async function performDocumentVerification({ cpfDigits, nome, front, back, identidade }) {
  // Documento só pode ser usado UMA vez por lote — exige que POST /api/sessao já
  // tenha aberto o lote (senão nem existe o que usar) e trava reenvio no mesmo
  // lote (só um POST /api/sessao novo libera de novo). É isso que garante o
  // "exatamente 4 sessões por lote" (questionário + documento + liveness + face match),
  // em vez de acumular reenvios soltos no mesmo vendor_data.
  let batch = 1;
  if (cpfDigits) {
    const claim = await claimDocumentSlot(cpfDigits);
    if (!claim.started) {
      return {
        blocked: true, httpStatus: 428,
        body: {
          error: 'PROCESSO_NAO_INICIADO',
          message: 'Chame POST /api/sessao antes de enviar o documento — é isso que abre o lote pra esse CPF.',
        },
      };
    }
    if (claim.alreadyUsed) {
      return {
        blocked: true, httpStatus: 409,
        body: {
          error: 'DOCUMENTO_JA_ENVIADO_NESTE_LOTE',
          message: 'Já foi enviado um documento neste lote. Chame POST /api/sessao de novo pra abrir um lote novo antes de reenviar.',
        },
      };
    }
    batch = claim.batch;
  }
  const vendorData = buildVendorData(nome, cpfDigits, batch);

  // Guarda o que foi enviado (documento gerado/enviado frente/verso) já aqui, antes
  // de qualquer bloqueio — "tudo que foi enviado" precisa ficar recuperável mesmo
  // que o resto do fluxo pare, e reaproveitável depois via /api/arquivos.
  await Promise.all([
    recordVerificationFile(cpfDigits, vendorData, 'document_front', front.mimetype, front.buffer).catch((error) => {
      console.error('Falha ao registrar arquivo (document_front):', error.message);
    }),
    back
      ? recordVerificationFile(cpfDigits, vendorData, 'document_back', back.mimetype, back.buffer).catch((error) => {
        console.error('Falha ao registrar arquivo (document_back):', error.message);
      })
      : null,
  ]);

  const form = new FormData();
  form.append('front_image', new Blob([front.buffer], { type: front.mimetype }), front.originalname || 'front.png');
  if (back) form.append('back_image', new Blob([back.buffer], { type: back.mimetype }), back.originalname || 'back.png');
  form.append('perform_document_liveness', 'true');
  form.append('save_api_request', 'true');
  form.append('vendor_data', vendorData);
  appendMetadata(form, nome);

  let result;
  try {
    const response = await fetch(`${diditBase}/id-verification/`, {
      method: 'POST', headers: diditHeaders(), body: form,
    });
    result = await parseDiditResponse(response);
  } catch (error) {
    if (cpfDigits) await releaseDocumentSlot(cpfDigits).catch(() => {});
    throw error;
  }
  const idVerification = result.id_verification || {};

  // `identidade` só vem preenchido quando o documento foi gerado por nós (fluxo
  // /api/verificacao) — é o número/órgão/UF/emissão que realmente foi desenhado
  // no documento (dado real da NomadPay ou sorteado), não uma nova tentativa de
  // adivinhar isso depois. Ver buildDocumentData() em src/services/documentGenerator.js.
  recordVerificationStep(cpfDigits, vendorData, 'document', idVerification.status, {
    ...result,
    ...(identidade ? { identidadeGerada: identidade } : {}),
  }).catch((error) => {
    console.error('Falha ao registrar etapa de verificação (document):', error.message);
  });

  // A Didit pode devolver status "Approved" mesmo alertando que esse rosto já
  // apareceu numa OUTRA sessão de documento (id-verification tem seu próprio aviso
  // de duplicidade, separado do Face Search da selfie). Não confiamos só no status.
  // O CPF não é bloqueado por isso — só devolve o erro dessa chamada.
  //
  // Esse aviso não sabe se a "outra sessão" é do MESMO CPF (a própria pessoa
  // reenviando o documento — inclusive num lote/vendor_data diferente, uma nova
  // tentativa legítima) ou de um CPF diferente (fraude de verdade) — só aponta o
  // session_id. Confirma consultando o vendor_data dessa sessão e comparando o CPF
  // embutido nele (vendorDataCpf): mesmo CPF não bloqueia AQUI (o documento pode ser
  // regerado à vontade em qualquer lote) — quem trava a repetição de verdade é a
  // selfie logo depois (evaluateFaceDuplicate, que já não dá esse desconto pro
  // mesmo CPF). CPF diferente aqui no documento, ou não deu pra confirmar, bloqueia
  // por segurança.
  const duplicateWarning = (idVerification.warnings || []).find(
    (warning) => warning.risk === 'POSSIBLE_DUPLICATED_USER',
  );
  if (duplicateWarning) {
    const duplicatedSessionId = duplicateWarning.additional_data?.duplicated_session_id;
    const duplicatedVendorData = duplicatedSessionId ? await fetchDiditSessionVendorData(duplicatedSessionId) : null;
    if (vendorDataCpf(duplicatedVendorData) !== cpfDigits) {
      return {
        blocked: true, httpStatus: 409,
        body: { error: 'Foi encontrado um documento com o mesmo rosto em outra sessão.' },
      };
    }
  }

  const portraitUrl = idVerification.portrait_image;
  if (!portraitUrl) {
    return { blocked: true, httpStatus: 422, body: { error: 'A Didit não extraiu um retrato do documento.', result } };
  }
  let portraitResponse;
  try {
    portraitResponse = await fetchWithRetry(portraitUrl);
  } catch (error) {
    throw new Error(`Não foi possível baixar o retrato temporário retornado pela Didit: ${error.message}`);
  }
  const portrait = Buffer.from(await portraitResponse.arrayBuffer());
  recordVerificationFile(cpfDigits, vendorData, 'document_portrait', 'image/jpeg', portrait).catch((error) => {
    console.error('Falha ao registrar arquivo (document_portrait):', error.message);
  });

  return {
    blocked: false, httpStatus: 200, idVerification, result, portrait, vendorData,
    body: { vendorData, tipo: idVerification.document_type, nome: idVerification.full_name || nome, result },
  };
}

// Avalia os matches do Face Search e aplica a política de duplicidade facial.
// Ignora só a correspondência do MESMO vendor_data (a própria sessão/lote atual) —
// qualquer outro lote do mesmo CPF (vendor_data com sufixo "-N" diferente, ver
// buildVendorData) já conta como duplicidade: só a primeira verificação daquele
// rosto passa limpo, uma nova tentativa depois (mesmo sendo o mesmo CPF) é
// bloqueada aqui, na selfie. Considera sessão aprovada (e não allowlisted) para as
// faixas de similaridade; o blocklist, por outro lado, vale para qualquer match.
function evaluateFaceDuplicate(matches, currentVendorData) {
  const safeMatches = Array.isArray(matches) ? matches : [];

  const blocklistedMatch = safeMatches.find((match) => match.is_blocklisted === true);

  const otherAccountMatches = safeMatches.filter((match) => {
    return (
      match.vendor_data &&
      match.vendor_data !== currentVendorData &&
      match.status === 'Approved' &&
      match.is_allowlisted !== true
    );
  });

  const blockedDuplicate = otherAccountMatches.find(
    (match) => match.similarity_percentage >= FACE_DUPLICATE_BLOCK_THRESHOLD,
  );

  const reviewDuplicate = otherAccountMatches.find(
    (match) =>
      match.similarity_percentage >= FACE_DUPLICATE_REVIEW_THRESHOLD &&
      match.similarity_percentage < FACE_DUPLICATE_BLOCK_THRESHOLD,
  );

  return { blocklistedMatch, blockedDuplicate, reviewDuplicate, otherAccountMatches };
}

// Última etapa do fluxo (em ambos os formatos de API) — por isso toda resposta
// daqui pra frente (aprovada, em revisão, bloqueada ou com prova de vida
// reprovada) já registra a etapa e devolve o `resumoCompleto`: NomadPay +
// Legitimuz + ip + document + selfie + arquivos juntos, pra não precisar de uma
// segunda chamada pra reunir tudo.
async function performSelfieVerification({
  cpfDigits, nome, vendorData, selfieBuffer, selfieMimetype, selfieOriginalname, portraitBuffer,
}) {
  const finalize = async (httpStatus, status, extra) => {
    recordVerificationStep(cpfDigits, vendorData, 'selfie', status, extra).catch((error) => {
      console.error('Falha ao registrar etapa de verificação (selfie):', error.message);
    });
    const resumoCompleto = cpfDigits
      ? await getFullBundle(cpfDigits).catch((error) => {
        console.error('Falha ao montar o resumo completo do CPF:', error.message);
        return null;
      })
      : null;
    return {
      httpStatus,
      body: { vendorData, ...extra, ...(resumoCompleto ? { resumoCompleto } : {}) },
    };
  };

  // O lote/vendor_data já foi resolvido lá no performDocumentVerification dessa
  // mesma tentativa (ou lido do lote atual do CPF, ver /api/selfie) — passive-liveness
  // e face-match abaixo reaproveitam o MESMO vendor_data, sem reservar de novo.
  // Selfie também só pode ser usada UMA vez por lote (mesma trava do documento).
  if (cpfDigits) {
    const claim = await claimSelfieSlot(cpfDigits);
    if (!claim.started) {
      return {
        httpStatus: 428,
        body: {
          error: 'PROCESSO_NAO_INICIADO',
          message: 'Chame POST /api/sessao antes de enviar a selfie — é isso que abre o lote pra esse CPF.',
        },
      };
    }
    if (claim.alreadyUsed) {
      return {
        httpStatus: 409,
        body: {
          error: 'SELFIE_JA_ENVIADA_NESTE_LOTE',
          message: 'Já foi enviada uma selfie neste lote. Chame POST /api/sessao de novo pra abrir um lote novo antes de reenviar.',
        },
      };
    }
  }

  const selfieBlob = new Blob([selfieBuffer], { type: selfieMimetype });
  const filename = selfieOriginalname || 'selfie.jpg';

  // 1) Passive Liveness — save_api_request=true cadastra o rosto aprovado no índice
  // facial da aplicação, para que o Face Search consiga encontrá-lo depois.
  const livenessForm = new FormData();
  livenessForm.append('user_image', selfieBlob, filename);
  livenessForm.append('face_liveness_score_decline_threshold', '30');
  livenessForm.append('save_api_request', 'true');
  livenessForm.append('vendor_data', vendorData);
  appendMetadata(livenessForm, nome);

  // Só a primeira chamada devolve o lote se falhar: depois dela o rosto já foi
  // cadastrado na Didit, e repetir no mesmo lote daria duplicidade.
  let liveness;
  try {
    const livenessResponse = await fetch(`${diditBase}/passive-liveness/`, {
      method: 'POST', headers: diditHeaders(), body: livenessForm,
    });
    liveness = await parseDiditResponse(livenessResponse);
  } catch (error) {
    if (cpfDigits) await releaseSelfieSlot(cpfDigits).catch(() => {});
    throw error;
  }

  if (liveness.liveness?.status !== 'Approved') {
    return finalize(400, liveness.liveness?.status, {
      error: `Prova de vida com status ${liveness.liveness?.status}; fluxo interrompido.`,
      liveness,
    });
  }

  // 2) Face Search — save_api_request=false: consulta pontual, não cria novo enrollment.
  const faceSearchForm = new FormData();
  faceSearchForm.append('user_image', selfieBlob, filename);
  faceSearchForm.append('search_type', 'most_similar');
  faceSearchForm.append('save_api_request', 'false');
  faceSearchForm.append('vendor_data', vendorData);
  appendMetadata(faceSearchForm, nome);

  const faceSearchResponse = await fetch(`${diditBase}/face-search/`, {
    method: 'POST', headers: diditHeaders(), body: faceSearchForm,
  });
  const faceSearchResult = await parseDiditResponse(faceSearchResponse);
  const faceSearch = faceSearchResult.face_search || faceSearchResult;

  // 3) Regra de duplicidade. Não confiamos só em face_search.status === 'Approved' —
  // a Didit pode aprovar mesmo encontrando um rosto duplicado; é preciso olhar os matches.
  const { blocklistedMatch, blockedDuplicate, reviewDuplicate } = evaluateFaceDuplicate(
    faceSearch.matches,
    vendorData,
  );

  if (blocklistedMatch || blockedDuplicate) {
    // O CPF não é bloqueado por isso — só devolve o erro dessa chamada (sem pedir
    // reenvio de foto nem impedir tentativas futuras).
    recordVerificationStep(cpfDigits, vendorData, 'selfie', 'duplicate_face', { liveness, faceSearch }).catch((error) => {
      console.error('Falha ao registrar etapa de verificação (selfie):', error.message);
    });
    return { httpStatus: 409, body: { error: 'Este rosto já está associado a outra conta (foto duplicada).' } };
  }

  if (reviewDuplicate) {
    return finalize(202, 'manual_review', {
      status: 'manual_review',
      reason: 'POSSIBLE_DUPLICATED_FACE',
      message: 'A verificação foi encaminhada para análise.',
      liveness,
      faceSearch,
    });
  }

  // 4) Face Match — só roda se não houve bloqueio nem revisão.
  const faceMatchForm = new FormData();
  faceMatchForm.append('user_image', selfieBlob, filename);
  faceMatchForm.append('ref_image', new Blob([portraitBuffer], { type: 'image/jpeg' }), 'document-portrait.jpg');
  faceMatchForm.append('face_match_score_decline_threshold', '50');
  faceMatchForm.append('save_api_request', 'true');
  faceMatchForm.append('vendor_data', vendorData);
  appendMetadata(faceMatchForm, nome);

  const faceMatchResponse = await fetch(`${diditBase}/face-match/`, {
    method: 'POST', headers: diditHeaders(), body: faceMatchForm,
  });
  const faceMatch = await parseDiditResponse(faceMatchResponse);

  return finalize(200, faceMatch.face_match?.status || 'approved', { liveness, faceSearch, faceMatch });
}

async function anexarImportNomad(resposta, cpfDigits) {
  let payload = resposta;
  if (cpfDigits && !payload.resumoCompleto) {
    const resumoCompleto = await getFullBundle(cpfDigits).catch((error) => {
      console.error('Falha ao montar o resumo completo do CPF:', error.message);
      return null;
    });
    if (resumoCompleto) payload = { ...resposta, resumoCompleto };
  }
  const { status, body } = await importarParaNomad(payload);
  return { ...payload, importNomad: { status, ...body } };
}

// ===================== Endpoints =====================

// Consulta os dados do CPF (nome, filiação, RG, endereço etc.) usados para preencher o
// documento gerado automaticamente. Mantém o formato de resposta cru da NomadPay em
// caso de sucesso — é o que `public/cnh-generator.js` espera — só troca a mensagem de
// erro por uma estável nossa quando o CPF não é encontrado na base do fornecedor.
app.get('/api/cpf', requireBearerToken, cpfLookupRateLimit, async (req, res, next) => {
  try {
    const cpfDigits = parseCpfParam(req, res);
    if (!cpfDigits) return;

    const { nomadResult: result, legitimuzResult: fallbackLegitimuzResult } = await resolveCpfData(cpfDigits);

    if (!result.found) return res.status(404).json({ success: false, message: result.message });

    // Gate de compliance: PEP, óbito ou situação cadastral irregular (só pela
    // Legitimuz — ver compliance.js) bloqueia a geração do documento.
    const compliance = await evaluateCpfCompliance(cpfDigits, { legitimuzResult: fallbackLegitimuzResult });

    // Se a Legitimuz já não tinha sido consultada pelo fallback acima, essa é uma
    // chamada nova (feita dentro de evaluateCpfCompliance) — persiste pra aparecer na
    // consulta completa (getFullBundle) depois, em vez de descartar o resultado.
    if (!fallbackLegitimuzResult && compliance.legitimuzResult) {
      const lr = compliance.legitimuzResult;
      recordCpfConsulta(cpfDigits, 'legitimuz', lr.found, lr.found ? lr.data : lr.raw).catch((error) => {
        console.error('Falha ao registrar consulta de CPF (legitimuz):', error.message);
      });
    }

    if (compliance.blocked) {
      return res.status(compliance.httpStatus).json({ status: 'blocked', reason: compliance.reason, error: compliance.message, message: compliance.message });
    }

    res.json(result.data);
  } catch (error) { next(error); }
});

// Checagem KYC/AML por CPF na Legitimuz: dados cadastrais, PEP, sanções, mandados de
// prisão, renda presumida, processos e vínculo com apostas.
app.get('/api/legitimuz', requireBearerToken, cpfLookupRateLimit, async (req, res, next) => {
  try {
    const cpfDigits = parseCpfParam(req, res);
    if (!cpfDigits) return;

    const result = await checkCpfLegitimuz(cpfDigits);
    recordCpfConsulta(cpfDigits, 'legitimuz', result.found, result.found ? result.data : result.raw).catch((error) => {
      console.error('Falha ao registrar consulta de CPF (legitimuz):', error.message);
    });

    if (!result.found) return res.status(404).json({ success: false, message: result.message });
    res.json(result.data);
  } catch (error) { next(error); }
});

// Consulta combinada: roda NomadPay e Legitimuz em paralelo e devolve os dois
// resultados completos — visão única do CPF pros dois fornecedores.
app.get('/api/consulta', requireBearerToken, cpfLookupRateLimit, async (req, res, next) => {
  try {
    const cpfDigits = parseCpfParam(req, res);
    if (!cpfDigits) return;

    const [nomadResult, legitimuzResult] = await Promise.allSettled([
      lookupCpfNomadPay(cpfDigits),
      checkCpfLegitimuz(cpfDigits),
    ]);

    const buildBlock = (settled) => {
      if (settled.status === 'rejected') {
        return { found: false, message: settled.reason?.message || 'Falha ao consultar o fornecedor.' };
      }
      const result = settled.value;
      return result.found
        ? { found: true, data: result.data }
        : { found: false, message: result.message };
    };

    const nomad = buildBlock(nomadResult);
    const legitimuz = buildBlock(legitimuzResult);

    recordCpfConsulta(cpfDigits, 'nomadpay', nomad.found, nomad.found ? nomad.data : nomad).catch(() => {});
    recordCpfConsulta(cpfDigits, 'legitimuz', legitimuz.found, legitimuz.found ? legitimuz.data : legitimuz).catch(() => {});

    res.json({ cpf: cpfDigits, nomad, legitimuz });
  } catch (error) { next(error); }
});

// Gera uma foto 3x4 sintética (OpenAI gpt-image-2) a partir de nascimento + sexo.
// Cada chamada custa crédito — Bearer obrigatório. Validação (data/sexo)
// acontece ANTES da OpenAI. Ver src/services/rostoGenerator.js.
app.post('/api/gerar-rosto', requireBearerToken, async (req, res) => {
  try {
    const { nascimento, sexo } = req.body ?? {};
    const { arquivo, caracteristicas } = await gerarRosto({ nascimento, sexo });
    res.json({ sucesso: true, url: `/rostos/${arquivo}`, caracteristicas });
  } catch (error) {
    if (error instanceof RostoValidationError || error.status === 400) {
      return res.status(400).json({ sucesso: false, erro: error.message });
    }
    console.error(error);
    res.status(500).json({ sucesso: false, erro: error.message });
  }
});

// Baixa o arquivo mais recente de um "kind" (document_front, document_back,
// document_portrait, selfie) enviado/gerado durante o fluxo desse CPF — é o que os
// links em `resumoCompleto.arquivos` apontam pra.
app.get('/api/arquivos/:cpf/:kind', requireBearerToken, async (req, res, next) => {
  try {
    const cpfDigits = String(req.params.cpf || '').replace(/\D/g, '');
    if (cpfDigits.length !== 11) return res.status(400).json({ error: 'CPF inválido.' });

    const file = await getLatestVerificationFile(cpfDigits, req.params.kind);
    if (!file) return res.status(404).json({ error: 'Arquivo não encontrado para esse CPF/kind.' });

    res.type(file.mime_type || 'application/octet-stream').send(file.file_data);
  } catch (error) { next(error); }
});

// Chamadas avulsas (fluxo manual, em etapas) — não agrupam em uma sessão no
// console da Didit. Cada uma é uma requisição HTTP separada; quem integra decide
// a ordem e o ritmo (ip → document → selfie). Ver /api/verificacao pro fluxo
// completo numa chamada só.
function questionarioPendenteBody() {
  const message = 'Responda o questionário antes: POST /api/sessao (pega a URL, abra num navegador, responda SIM) e depois GET /api/sessao/:sessionId.';
  return { status: 'blocked', reason: 'QUESTIONARIO_NAO_RESPONDIDO', error: message, message };
}

app.post('/api/ip', requireBearerToken, requireApiKey, async (req, res, next) => {
  try {
    const nome = String(req.body.nome || '').trim() || undefined;
    const cpfDigits = String(req.body.cpf || '').replace(/\D/g, '') || undefined;
    if (!cpfDigits) return res.status(400).json({ error: 'CPF é obrigatório.' });

    // Mesmo gate de questionário do /api/verificacao — performIpCheck também é
    // usado por /api/verificacao, que já se auto-protege antes de chegar aqui.
    const questionario = await findApprovedQuestionnaire(cpfDigits, QUESTIONARIO_MAX_AGE_MINUTES);
    if (!questionario) return res.status(403).json(questionarioPendenteBody());

    const outcome = await performIpCheck(req, { nome, cpfDigits });
    res.status(outcome.httpStatus).json(outcome.body);
  } catch (error) { next(error); }
});

// ---- Sessão hospedada única (Questionnaire + Device & IP Analysis no mesmo workflow) ----
// Usada SÓ pela página de demo (public/), que roda num navegador de verdade — não
// existe atalho servidor-a-servidor pra nenhum dos dois módulos (confirmado na doc
// da Didit: ambos são "session-only", só o SDK rodando no navegador da pessoa
// coleta o fingerprint/confere o código). Uma sessão só, criada no início do
// fluxo, resolve as duas coisas de uma vez — metade do custo de ter duas sessões
// separadas, e é reaproveitada (ver localStorage em app.js) em vez de criar uma
// nova a cada cancelamento/retry, então não dobra de novo por aí.
// Exige CPF consultado antes (ver findRecentCpfConsulta) — é isso que garante que
// TODO mundo que consumir a API (não só a página de demo) segue exatamente o
// mesmo ciclo CPF → Questionário (tela hospedada, "Secured by Didit") → Foto → Enviar,
// com o nome sempre etiquetado certo no dashboard da Didit desde essa etapa.
app.post('/api/sessao', requireBearerToken, requireApiKey, async (req, res, next) => {
  try {
    if (!onboardingWorkflowId) {
      return res.status(500).json({ error: 'DIDIT_IP_WORKFLOW_ID não configurada.' });
    }
    const cpfDigits = String(req.body.cpf || '').replace(/\D/g, '');
    if (cpfDigits.length !== 11) return res.status(400).json({ error: 'CPF inválido.' });

    const [nomadConsulta, legitimuzConsulta] = await Promise.all([
      findRecentCpfConsulta(cpfDigits, 'nomadpay', CPF_CONSULTA_MAX_AGE_MINUTES),
      findRecentCpfConsulta(cpfDigits, 'legitimuz', CPF_CONSULTA_MAX_AGE_MINUTES),
    ]);
    if (!nomadConsulta && !legitimuzConsulta) {
      return res.status(428).json({
        error: 'CPF_NAO_CONSULTADO',
        message: 'Consulte o CPF antes: GET /api/cpf, /api/legitimuz ou /api/consulta — e depois chame /api/sessao com o mesmo cpf.',
      });
    }
    // Gate de compliance ANTES de abrir a sessão hospedada (mesmo gate de
    // /api/cpf e /api/verificacao). Sem isso, um CPF que vai ser barrado lá na
    // frente (óbito/PEP/situação cadastral irregular, conforme BLOCK_*) ainda
    // recebia a tela da Didit, respondia, e só então tomava o
    // bloqueio — e quem integra reabria sessão nova, num loop sem saída
    // (CPF com situação SUSPENSA em 15/10/2026). Reaproveita a consulta Legitimuz
    // já gravada pelo passo anterior; só consulta de novo se não houver uma.
    const compliance = await evaluateCpfCompliance(cpfDigits, {
      legitimuzResult: legitimuzConsulta?.found ? { found: true, data: legitimuzConsulta.data } : null,
    });
    if (!legitimuzConsulta?.found && compliance.legitimuzResult) {
      const lr = compliance.legitimuzResult;
      recordCpfConsulta(cpfDigits, 'legitimuz', lr.found, lr.found ? lr.data : lr.raw).catch((error) => {
        console.error('Falha ao registrar consulta de CPF (legitimuz):', error.message);
      });
    }
    if (compliance.blocked) {
      return res.status(compliance.httpStatus).json({ status: 'blocked', reason: compliance.reason, error: compliance.message, message: compliance.message });
    }

    const nome =
      (nomadConsulta?.found && nomadConsulta.data?.data?.pessoa?.dados?.NOME) ||
      (legitimuzConsulta?.found && legitimuzConsulta.data?.basic_data?.name) ||
      undefined;
    // Aqui é o "início do processo" pro usuário (CPF já consultado, abrindo a
    // sessão hospedada) — SEMPRE avança pro próximo lote/vendor_data (sufixo
    // "-N", ver buildVendorData), mesmo que o anterior não tenha sido usado até o
    // fim. performDocumentVerification/performSelfieVerification dessa mesma
    // tentativa só LEEM esse lote (getCurrentDiditBatch), não criam um novo.
    const batch = await startNewDiditBatch(cpfDigits);
    const vendorData = buildVendorData(nome, cpfDigits, batch);

    const response = await fetch(`${diditBase}/session/`, {
      method: 'POST',
      headers: diditHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        workflow_id: onboardingWorkflowId,
        vendor_data: vendorData,
        metadata: nome ? { nome } : undefined,
      }),
    });
    const session = await parseDiditResponse(response);
    // Sem prefixo de idioma a tela hospedada abre em inglês; /pt-BR/ força português.
    const url = String(session.url || '').replace(
      /^(https:\/\/verify\.didit\.me)\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?session\//,
      `$1/${DIDIT_SESSION_LANGUAGE}/session/`,
    );
    res.json({ sessionId: session.session_id, url });
  } catch (error) { next(error); }
});

// Chamado (pela página de demo, depois da pessoa responder na aba da Didit, OU
// por qualquer outro sistema fazendo polling) pra buscar a decisão da sessão e
// tirar dela os dois resultados: questionnaire_responses[] (grava em
// questionnaire_verifications, a mesma tabela/gate que /api/verificacao consulta)
// e ip_analyses[] (só devolvido pra auditoria/exibição; não tem gate próprio).
app.get('/api/sessao/:sessionId', requireBearerToken, requireApiKey, async (req, res, next) => {
  try {
    const response = await fetch(`${diditBase}/session/${req.params.sessionId}/decision/`, {
      headers: diditHeaders(),
    });
    const decision = await parseDiditResponse(response);

    const ipAnalysis = (decision.ip_analyses || [])[0] || null;
    const questionnaire = (decision.questionnaire_responses || [])[0] || null;
    const questionarioStatus = questionnaire?.status || null;
    const answer = (questionnaire?.sections || [])
      .flatMap((section) => section.items || [])
      .find((item) => item.element_type === 'SINGLE_CHOICE' && item.answer)?.answer?.value || null;
    const resposta = answer ? (answer === QUESTIONARIO_RESPOSTA_SIM ? 'SIM' : 'NAO') : null;
    const aprovado = questionarioStatus === 'Approved' && resposta === 'SIM';
    // Por que não liberou — tudo menos PENDENTE é final: a sessão não vai mais
    // virar SIM, quem integra para o polling e abre outro POST /api/sessao.
    // SEM_RESPOSTA acontece quando a pergunta está como opcional no Console da
    // Didit: a pessoa avança sem marcar nada e a Didit aprova mesmo assim.
    let motivo = null;
    if (!aprovado) {
      if (!questionarioStatus || ['Not Started', 'In Progress'].includes(questionarioStatus)) motivo = 'PENDENTE';
      else if (resposta === 'NAO') motivo = 'RESPONDEU_NAO';
      else if (questionarioStatus !== 'Approved') motivo = 'NAO_APROVADO_DIDIT';
      else motivo = 'SEM_RESPOSTA';
    }

    // O CPF vem do vendor_data que o próprio POST /api/sessao montou — é ele que
    // amarra a resposta ao CPF que o gate vai checar depois.
    const cpfDigits = vendorDataCpf(decision.vendor_data);
    if (cpfDigits && questionnaire) {
      recordQuestionnaireAttempt(cpfDigits, req.params.sessionId, questionarioStatus, answer, decision, aprovado).catch((error) => {
        console.error('Falha ao registrar questionário (sessão hospedada):', error.message);
      });
    }

    res.json({ status: decision.status, questionarioStatus, resposta, aprovado, motivo, ipAnalysis });
  } catch (error) { next(error); }
});

app.post(
  '/api/document',
  requireBearerToken,
  requireApiKey,
  upload.fields([{ name: 'front', maxCount: 1 }, { name: 'back', maxCount: 1 }]),
  async (req, res, next) => {
    try {
      const front = req.files?.front?.[0];
      const back = req.files?.back?.[0];
      if (!front) return res.status(400).json({ error: 'A frente é obrigatória.' });

      const cpfDigits = String(req.body.cpf || '').replace(/\D/g, '') || undefined;
      const nome = String(req.body.nome || '').trim() || undefined;

      // performDocumentVerification resolve o vendor_data (com o lote certo) e
      // devolve em outcome.vendorData — /api/selfie (endpoint seguinte) reaproveita
      // esse mesmo lote via getCurrentDiditBatch, não recalcula um novo.
      const outcome = await performDocumentVerification({ cpfDigits, nome, front, back });
      if (!outcome.blocked) {
        sessions.set(outcome.vendorData, { portrait: outcome.portrait, nome, createdAt: Date.now() });
      }
      res.status(outcome.httpStatus).json(outcome.body);
    } catch (error) { next(error); }
  },
);

app.post('/api/selfie', requireBearerToken, requireApiKey, upload.single('selfie'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'A selfie é obrigatória.' });
    const cpfDigits = String(req.body.cpf || '').replace(/\D/g, '') || undefined;
    const nome = String(req.body.nome || '').trim() || undefined;
    // Mesmo lote que /api/document acabou de resolver pra esse CPF (só lê, não
    // reserva outra sessão) — precisa bater com a chave usada em sessions.set().
    const batch = cpfDigits ? await getCurrentDiditBatch(cpfDigits) : 1;
    const vendorData = buildVendorData(nome, cpfDigits, batch);
    const session = sessions.get(vendorData);
    if (!session) return res.status(400).json({ error: 'Envie e aprove o documento antes da selfie.' });

    recordVerificationFile(cpfDigits, vendorData, 'selfie', req.file.mimetype, req.file.buffer).catch((error) => {
      console.error('Falha ao registrar arquivo (selfie):', error.message);
    });

    const outcome = await performSelfieVerification({
      cpfDigits, nome, vendorData,
      selfieBuffer: req.file.buffer, selfieMimetype: req.file.mimetype, selfieOriginalname: req.file.originalname,
      portraitBuffer: session.portrait,
    });

    if (outcome.httpStatus === 200) sessions.delete(vendorData);
    res.status(outcome.httpStatus).json(outcome.body);
  } catch (error) { next(error); }
});


// Fluxo completo numa chamada só: CPF entra, a Didit e o resumo completo saem.
// Gera a foto 3x4 do documento e, a partir dela, a selfie da prova de vida.
app.post('/api/verificacao', requireBearerToken, requireApiKey, upload.single('foto'), async (req, res, next) => {
  try {
    const cpfDigits = String(req.body.cpf || '').replace(/\D/g, '');
    if (cpfDigits.length !== 11) return res.status(400).json({ error: 'CPF inválido.' });

    // 0) Gate de questionário — precisa ter passado pela sessão hospedada (POST
    // /api/sessao + GET /api/sessao/:id) com resposta SIM, pra esse mesmo CPF, há no
    // máximo QUESTIONARIO_MAX_AGE_MINUTES.
    const questionario = await findApprovedQuestionnaire(cpfDigits, QUESTIONARIO_MAX_AGE_MINUTES);
    if (!questionario) return res.status(403).json(questionarioPendenteBody());

    // 1) Consulta o CPF.
    const { nomadResult, legitimuzResult: fallbackLegitimuzResult } = await resolveCpfData(cpfDigits);

    if (!nomadResult.found) return res.status(404).json({ success: false, message: nomadResult.message });

    // Gate de compliance: PEP, óbito ou situação cadastral irregular (só pela
    // Legitimuz — ver compliance.js) bloqueia a geração do documento.
    const compliance = await evaluateCpfCompliance(cpfDigits, { legitimuzResult: fallbackLegitimuzResult });
    if (!fallbackLegitimuzResult && compliance.legitimuzResult) {
      const lr = compliance.legitimuzResult;
      recordCpfConsulta(cpfDigits, 'legitimuz', lr.found, lr.found ? lr.data : lr.raw)
        .catch((error) => console.error('Falha ao registrar consulta de CPF (legitimuz):', error.message));
    }
    if (compliance.blocked) {
      return res.status(compliance.httpStatus).json({ status: 'blocked', reason: compliance.reason, error: compliance.message, message: compliance.message });
    }

    // 2) Foto 3x4 sintética a partir de nascimento/sexo da consulta — sempre
    // gerada pelo servidor, não aceita mais `foto` enviada pelo cliente.
    let fotoBuffer;
    try {
      const { nascimento, sexo } = cadastroParaRosto(nomadResult.data);
      const gerado = await gerarRosto({ nascimento, sexo });
      fotoBuffer = gerado.buffer;
    } catch (error) {
      if (error instanceof RostoValidationError || error.status === 400) {
        return res.status(400).json({ sucesso: false, erro: error.message });
      }
      return res.status(500).json({ sucesso: false, erro: error.message });
    }

    // 2b) Selfie da prova de vida: a mesma foto 3x4 do documento, editada
    // pra parecer selfie de celular. Se a edição falhar, manda o retrato do
    // documento mesmo — o fluxo não para por causa da OpenAI.
    let selfieBuffer;
    let selfieArquivo;
    try {
      const selfie = await gerarSelfieDeBuffer(fotoBuffer);
      selfieBuffer = selfie.buffer;
      selfieArquivo = selfie.arquivo;
    } catch (error) {
      console.error('Falha ao editar selfie; usando foto do documento:', error.message);
      selfieBuffer = fotoBuffer;
      selfieArquivo = 'selfie-documento.jpg';
    }

    // 3) Gera o documento (CNH ou RG, decidido pelos dados do CPF) a partir da foto.
    const { frenteBuffer, versoBuffer, formData, documentType, identidade } =
      await generateDocumentoImages(cpfDigits, nomadResult.data, fotoBuffer);
    const nome = formData.nome;
    const tipo = documentType === 'rg' ? 'RG' : 'CNH';

    // 3) Documento gerado → Didit. (Checagem de IP via ip/risk/ removida do ciclo —
    // a Device & IP Analysis já vem coberta pela sessão hospedada do questionário.)
    // performDocumentVerification lê o lote atual do CPF (aberto pelo /api/sessao
    // do início do processo) — a selfie abaixo reaproveita docOutcome.vendorData,
    // não recalcula um novo.
    const front = { buffer: frenteBuffer, mimetype: 'image/png', originalname: 'frente.png' };
    const back = { buffer: versoBuffer, mimetype: 'image/png', originalname: 'verso.png' };
    const docOutcome = await performDocumentVerification({ cpfDigits, nome, front, back, identidade });
    if (docOutcome.blocked) {
      const resposta = await anexarImportNomad({ tipo, nome, ...docOutcome.body }, cpfDigits);
      return res.status(docOutcome.httpStatus).json(resposta);
    }

    // 4) Prova de vida — a selfie editada a partir da foto do documento,
    // comparada com o retrato que a Didit extraiu do documento.
    recordVerificationFile(cpfDigits, docOutcome.vendorData, 'selfie', 'image/jpeg', selfieBuffer).catch((error) => {
      console.error('Falha ao registrar arquivo (selfie):', error.message);
    });
    const selfieOutcome = await performSelfieVerification({
      cpfDigits, nome, vendorData: docOutcome.vendorData,
      selfieBuffer, selfieMimetype: 'image/jpeg', selfieOriginalname: selfieArquivo,
      portraitBuffer: docOutcome.portrait,
    });

    // Importa pra Nomad em qualquer desfecho da Didit (Approved, 409 de
    // duplicidade, selfie reprovada etc.). Falha da Nomad não derruba a
    // resposta da verificação — vai só em `importNomad`.
    const resposta = await anexarImportNomad({ tipo, nome, ...selfieOutcome.body }, cpfDigits);
    res.status(selfieOutcome.httpStatus).json(resposta);
  } catch (error) { next(error); }
});

// Importa o JSON de uma verificação (o arquivo .json inteiro, como sai do
// /api/verificacao) pra base da Nomad. Sem Bearer token: a autenticação é a
// key da Nomad, que fica só no .env (IMPORT_API_KEY) e nunca sai na resposta.
// Status e corpo da Nomad voltam sem alteração (200/400/401/409 dela).
// Limite maior que o express.json() global: o JSON traz raw_response da Didit.
app.post('/import', express.json({ limit: '10mb' }), async (req, res) => {
  const { status, body } = await importarParaNomad(req.body);
  res.status(status).json(body);
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(error.status || 500).json({
    error: error.message || 'Erro interno.',
    details: error.details,
  });
});

setInterval(() => {
  const cutoff = Date.now() - 15 * 60 * 1000;
  for (const [id, value] of sessions) if (value.createdAt < cutoff) sessions.delete(id);
}, 60_000).unref();

if (process.env.TEST_IP?.trim()) {
  console.warn(
    `⚠️  TEST_IP=${process.env.TEST_IP} está definido — TODA verificação de IP vai usar ` +
      'esse valor fixo, ignorando o IP real de quem clicar. Isso é só para teste local; ' +
      'remova TEST_IP do .env antes de subir em produção/VPS. Ver DEPLOY.md.',
  );
}
if (process.env.TRUST_PROXY !== 'true') {
  console.warn(
    '⚠️  TRUST_PROXY não está "true" — se este servidor rodar atrás de um proxy reverso ' +
      '(nginx, Cloudflare etc.), o IP capturado vai ser o do próprio proxy, não o do ' +
      'visitante. Ver DEPLOY.md.',
  );
}
if (serveFrontend && !process.env.DEMO_API_TOKEN?.trim()) {
  console.warn(
    '⚠️  DEMO_API_TOKEN não está definida — a página de demo (public/) não vai conseguir ' +
      'autenticar nas chamadas /api/*. Crie um token com `npm run token:create -- "Demo local"` ' +
      'e coloque no .env. Ver documentacao.md.',
  );
}
if (!(process.env.OPENAI_API_KEY || process.env.API_KEY_OPENAI)) {
  console.warn(
    '⚠️  OPENAI_API_KEY não está definida — POST /api/gerar-rosto e a geração automática ' +
      'de foto 3x4 em /api/verificacao vão falhar.',
  );
}

initSchema()
  .then(async () => {
    const tokens = await listApiTokens();
    if (tokens.filter((t) => !t.revoked_at).length === 0) {
      console.warn(
        '⚠️  Nenhum token de API ativo cadastrado ainda — todo /api/* vai responder 401. ' +
          'Crie o primeiro com `npm run token:create -- "Nome do cliente"`.',
      );
    }
    app.listen(port, () => {
      console.log(serveFrontend
        ? `API + demo em http://localhost:${port}`
        : `API em http://localhost:${port} (front desligado)`);
    });
  })
  .catch((error) => {
    console.error('Falha ao inicializar o schema do Postgres (DATABASE_URL configurada?):', error.message);
    process.exit(1);
  });
