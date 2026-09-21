import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';

import {
  initSchema, findProcessedDocument, markDocumentProcessed, registerIpAttempt,
  recordCpfConsulta, recordVerificationStep, recordVerificationFile,
  getLatestVerificationFile, getFullBundle, listApiTokens,
  recordEmailVerificationAttempt, findVerifiedEmail, findRecentCpfConsulta,
} from './src/db.js';
import { lookupCpfNomadPay } from './src/services/nomadpay.js';
import { checkCpfLegitimuz } from './src/services/legitimuz.js';
import { evaluateCpfCompliance } from './src/services/compliance.js';
import { generateDocumentoImages } from './src/services/documentGenerator.js';
import { requireBearerToken, rateLimit } from './src/middleware/auth.js';

const app = express();
const port = Number(process.env.PORT || 3000);
const apiKey = process.env.DIDIT_API_KEY;
const diditBase = 'https://verification.didit.me/v3';
// workflow_id de um workflow no Console da Didit com "Email" + "Device & IP
// Analysis" habilitados (os dois no MESMO workflow — uma sessão só cobre ambos).
// Usado exclusivamente pela página de demo (public/), como primeira etapa do
// ciclo — o /api/ip "clássico" (ip/risk/, chamado por /api/verificacao e pela
// própria página de demo depois) continua existindo e funcionando igual.
const onboardingWorkflowId = process.env.DIDIT_IP_WORKFLOW_ID;

// Política de duplicidade facial (Face Search). Configurável via .env — não são
// valores universais, ajuste conforme o apetite a risco do produto.
const FACE_DUPLICATE_BLOCK_THRESHOLD = Number(process.env.FACE_DUPLICATE_BLOCK_THRESHOLD || 95);
const FACE_DUPLICATE_REVIEW_THRESHOLD = Number(process.env.FACE_DUPLICATE_REVIEW_THRESHOLD || 90);

// Validade do email já confirmado (sessão hospedada, GET /api/sessao/:id com
// "Approved") — esse é o prazo que /api/ip e /api/verificacao aceitam sem exigir
// nova verificação.
const EMAIL_VERIFICATION_MAX_AGE_MINUTES = Number(process.env.EMAIL_VERIFICATION_MAX_AGE_MINUTES || 30);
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

// A página de demo (public/) é só mais um consumidor da API — chama os mesmos
// endpoints /api/* e precisa do mesmo Bearer token que qualquer cliente externo.
// Como não tem login no navegador, o token de demonstração (DEMO_API_TOKEN, criado
// com `npm run token:create`) é injetado no HTML aqui no servidor, nunca hardcoded
// no JS estático. Só a index.html passa por aqui; os demais arquivos (app.js,
// imagens, moldes) continuam servidos direto por express.static.
app.get(['/', '/index.html'], (_req, res) => {
  const html = fs.readFileSync(path.join(process.cwd(), 'public', 'index.html'), 'utf-8');
  const withToken = html.replace(
    '</head>',
    `<script>window.API_TOKEN = ${JSON.stringify(process.env.DEMO_API_TOKEN || '')};</script>\n</head>`,
  );
  res.type('html').send(withToken);
});
app.use(express.static('public'));

function requireApiKey(_req, res, next) {
  if (!apiKey) return res.status(500).json({ error: 'DIDIT_API_KEY não configurada.' });
  next();
}

const cpfLookupRateLimit = rateLimit({ windowMs: 60_000, max: 20 });
// Mais apertado que o de CPF: cada sessão criada é uma cobrança de verdade da
// Didit (Email + Device & IP Analysis), não dá pra deixar abusar.
const sessaoRateLimit = rateLimit({ windowMs: 60_000, max: 5 });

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

function buildVendorData(nome, cpfDigits) {
  const slug = slugify(nome) || 'sem-nome';
  return cpfDigits ? `${slug}-${cpfDigits}` : slug;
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

async function performDocumentVerification({ cpfDigits, documentNumber, nome, vendorData, front, back, identidade }) {
  // Guarda o que foi enviado (documento gerado/enviado frente/verso) já aqui, antes
  // de qualquer bloqueio — "tudo que foi enviado" precisa ficar recuperável mesmo
  // que o resto do fluxo pare, e reaproveitável depois via /api/arquivos.
  recordVerificationFile(cpfDigits, vendorData, 'document_front', front.mimetype, front.buffer).catch((error) => {
    console.error('Falha ao registrar arquivo (document_front):', error.message);
  });
  if (back) {
    recordVerificationFile(cpfDigits, vendorData, 'document_back', back.mimetype, back.buffer).catch((error) => {
      console.error('Falha ao registrar arquivo (document_back):', error.message);
    });
  }

  // Bloqueia ANTES de chamar a Didit — o objetivo é justamente não pagar de novo
  // por um CPF/documento que já foi verificado com sucesso antes.
  const alreadyProcessed = await findProcessedDocument(cpfDigits, documentNumber);
  if (alreadyProcessed) {
    const wasDuplicateBlock = alreadyProcessed.reason === 'blocked_duplicate_user';
    return {
      blocked: true, httpStatus: 409,
      body: {
        status: 'blocked',
        reason: wasDuplicateBlock ? 'POSSIBLE_DUPLICATED_USER' : 'DOCUMENT_ALREADY_SUBMITTED',
        message: wasDuplicateBlock
          ? 'Este CPF/documento já havia sido bloqueado antes por suspeita de duplicidade (rosto de outra sessão).'
          : 'Este CPF/documento já foi verificado anteriormente. Bloqueado para não gerar uma nova cobrança.',
        verifiedAt: alreadyProcessed.verified_at,
      },
    };
  }

  const form = new FormData();
  form.append('front_image', new Blob([front.buffer], { type: front.mimetype }), front.originalname || 'front.png');
  if (back) form.append('back_image', new Blob([back.buffer], { type: back.mimetype }), back.originalname || 'back.png');
  form.append('perform_document_liveness', 'true');
  form.append('save_api_request', 'true');
  form.append('vendor_data', vendorData);
  appendMetadata(form, nome);

  const response = await fetch(`${diditBase}/id-verification/`, {
    method: 'POST', headers: diditHeaders(), body: form,
  });
  const result = await parseDiditResponse(response);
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
  const duplicateWarning = (idVerification.warnings || []).find(
    (warning) => warning.risk === 'POSSIBLE_DUPLICATED_USER',
  );
  if (duplicateWarning) {
    // Não persiste bloqueio no CPF aqui (sem markDocumentProcessed) — é comum a Didit
    // acusar duplicidade por causa da FOTO enviada (ex.: mesma selfie reaproveitada),
    // não por fraude real. Bloquear o CPF permanentemente impediria o usuário de
    // corrigir isso reenviando um novo documento/foto (mesmo tratamento dado à
    // duplicidade de rosto do Face Search, em performSelfieVerification).
    return {
      blocked: true, httpStatus: 409,
      body: {
        status: 'blocked',
        reason: 'POSSIBLE_DUPLICATED_USER',
        message: 'Foi encontrado um documento com o mesmo rosto em outra sessão. Envie novamente o upload com outra imagem.',
        vendorData,
        result,
      },
    };
  }

  const portraitUrl = idVerification.portrait_image;
  if (!portraitUrl) {
    return { blocked: true, httpStatus: 422, body: { error: 'A Didit não extraiu um retrato do documento.', result } };
  }
  const portraitResponse = await fetch(portraitUrl);
  if (!portraitResponse.ok) throw new Error('Não foi possível baixar o retrato temporário retornado pela Didit.');
  const portrait = Buffer.from(await portraitResponse.arrayBuffer());
  recordVerificationFile(cpfDigits, vendorData, 'document_portrait', 'image/jpeg', portrait).catch((error) => {
    console.error('Falha ao registrar arquivo (document_portrait):', error.message);
  });

  if (idVerification.status === 'Approved') {
    await markDocumentProcessed(cpfDigits, documentNumber, vendorData, 'approved');
  }

  return {
    blocked: false, httpStatus: 200, idVerification, result, portrait,
    body: { vendorData, tipo: idVerification.document_type, nome: idVerification.full_name || nome, result },
  };
}

// Avalia os matches do Face Search e aplica a política de duplicidade facial.
// Ignora correspondências da própria conta (match.vendor_data === currentUserId) —
// uma nova verificação da mesma conta deve continuar permitida. Considera apenas
// correspondências de OUTRA conta com sessão aprovada (e não allowlisted) para as
// faixas de similaridade; o blocklist, por outro lado, vale para qualquer match.
function evaluateFaceDuplicate(matches, currentUserId) {
  const safeMatches = Array.isArray(matches) ? matches : [];

  const blocklistedMatch = safeMatches.find((match) => match.is_blocklisted === true);

  const otherAccountMatches = safeMatches.filter((match) => {
    return (
      match.vendor_data &&
      match.vendor_data !== currentUserId &&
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

  const livenessResponse = await fetch(`${diditBase}/passive-liveness/`, {
    method: 'POST', headers: diditHeaders(), body: livenessForm,
  });
  const liveness = await parseDiditResponse(livenessResponse);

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
    // Assim como no aviso de duplicidade do documento (performDocumentVerification),
    // não persistimos bloqueio nenhum no CPF por causa disso — o Face Search pode
    // acusar duplicidade pela FOTO específica enviada (ex.: mesma selfie reaproveitada
    // em outra conta de teste), então a resposta certa é pedir uma nova foto, não
    // barrar a conta de vez. Se o rosto for realmente o mesmo, uma nova foto dele
    // vai continuar batendo aqui — o retry não "escapa" de uma duplicidade real.
    return finalize(409, 'duplicate_face_retry', {
      status: 'retry_required',
      reason: 'FACE_ALREADY_USED_BY_ANOTHER_ACCOUNT',
      message: 'Este rosto já está associado a outra conta (foto duplicada). Envie novamente o upload com outra imagem.',
      liveness,
      faceSearch,
    });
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

// ===================== Endpoints =====================

// Consulta os dados do CPF (nome, filiação, RG, endereço etc.) usados para preencher o
// documento gerado automaticamente. Mantém o formato de resposta cru da NomadPay em
// caso de sucesso — é o que `public/cnh-generator.js` espera — só troca a mensagem de
// erro por uma estável nossa quando o CPF não é encontrado na base do fornecedor.
app.get('/api/cpf', requireBearerToken, cpfLookupRateLimit, async (req, res, next) => {
  try {
    const cpfDigits = parseCpfParam(req, res);
    if (!cpfDigits) return;

    const result = await lookupCpfNomadPay(cpfDigits);
    recordCpfConsulta(cpfDigits, 'nomadpay', result.found, result.found ? result.data : result.raw).catch((error) => {
      console.error('Falha ao registrar consulta de CPF (nomadpay):', error.message);
    });

    if (!result.found) return res.status(404).json({ success: false, message: result.message });

    // Gate de compliance: PEP ou óbito (NomadPay e/ou Legitimuz) bloqueia a geração
    // do documento — não adianta gerar CNH/RG pra um CPF que não pode ser verificado.
    const compliance = await evaluateCpfCompliance(cpfDigits, result.data);

    // A checagem já pagou por essa consulta à Legitimuz — persiste pra aparecer na
    // consulta completa (getFullBundle) depois, em vez de descartar o resultado.
    if (compliance.legitimuzResult) {
      const lr = compliance.legitimuzResult;
      recordCpfConsulta(cpfDigits, 'legitimuz', lr.found, lr.found ? lr.data : lr.raw).catch((error) => {
        console.error('Falha ao registrar consulta de CPF (legitimuz):', error.message);
      });
    }

    if (compliance.blocked) {
      return res.status(403).json({ status: 'blocked', reason: compliance.reason, message: compliance.message });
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
app.post('/api/ip', requireBearerToken, requireApiKey, async (req, res, next) => {
  try {
    const nome = String(req.body.nome || '').trim() || undefined;
    const cpfDigits = String(req.body.cpf || '').replace(/\D/g, '') || undefined;
    if (!cpfDigits) return res.status(400).json({ error: 'CPF é obrigatório.' });

    // Mesmo gate de e-mail do /api/verificacao — é aqui que o fluxo em etapas (usado
    // pela página de demo) faz a primeira chamada de verdade à Didit, então é aqui
    // que faz sentido barrar sem e-mail confirmado, sem precisar mudar performIpCheck
    // (que também é usado por /api/verificacao, que já se auto-protege antes de chegar aqui).
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ error: 'Email é obrigatório.' });
    const verifiedEmail = await findVerifiedEmail(email, EMAIL_VERIFICATION_MAX_AGE_MINUTES);
    if (!verifiedEmail) {
      return res.status(403).json({
        status: 'blocked',
        reason: 'EMAIL_NAO_VERIFICADO',
        message: 'Confirme o email antes: POST /api/sessao (pega a URL, abra num navegador) e depois GET /api/sessao/:sessionId.',
      });
    }

    const outcome = await performIpCheck(req, { nome, cpfDigits });
    res.status(outcome.httpStatus).json(outcome.body);
  } catch (error) { next(error); }
});

// ---- Sessão hospedada única (Email + Device & IP Analysis no mesmo workflow) ----
// Usada SÓ pela página de demo (public/), que roda num navegador de verdade — não
// existe atalho servidor-a-servidor pra nenhum dos dois módulos (confirmado na doc
// da Didit: ambos são "session-only", só o SDK rodando no navegador da pessoa
// coleta o fingerprint/confere o código). Uma sessão só, criada no início do
// fluxo, resolve as duas coisas de uma vez — metade do custo de ter duas sessões
// separadas, e é reaproveitada (ver localStorage em app.js) em vez de criar uma
// nova a cada cancelamento/retry, então não dobra de novo por aí.
// Exige CPF consultado antes (ver findRecentCpfConsulta) — é isso que garante que
// TODO mundo que consumir a API (não só a página de demo) segue exatamente o
// mesmo ciclo CPF → Email (tela hospedada, "Secured by Didit") → Foto → Enviar,
// com o nome sempre etiquetado certo no dashboard da Didit desde essa etapa.
app.post('/api/sessao', requireBearerToken, requireApiKey, sessaoRateLimit, async (req, res, next) => {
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
    const nome =
      (nomadConsulta?.found && nomadConsulta.data?.data?.pessoa?.dados?.NOME) ||
      (legitimuzConsulta?.found && legitimuzConsulta.data?.basic_data?.name) ||
      undefined;
    const vendorData = buildVendorData(nome, cpfDigits);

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
    res.json({ sessionId: session.session_id, url: session.url });
  } catch (error) { next(error); }
});

// Chamado (pela página de demo, depois do SDK fechar com didit:completed, OU por
// qualquer outro sistema fazendo polling) pra buscar a decisão da sessão e tirar
// dela os dois resultados: email_verifications[] (grava em email_verifications,
// a mesma tabela/gate que /api/verificacao consulta) e ip_analyses[] (só
// devolvido pra auditoria/exibição; não tem gate próprio).
app.get('/api/sessao/:sessionId', requireBearerToken, requireApiKey, async (req, res, next) => {
  try {
    const response = await fetch(`${diditBase}/session/${req.params.sessionId}/decision/`, {
      headers: diditHeaders(),
    });
    const decision = await parseDiditResponse(response);

    const ipAnalysis = (decision.ip_analyses || [])[0] || null;
    const emailVerification = (decision.email_verifications || [])[0] || null;
    const email = emailVerification?.email ? String(emailVerification.email).toLowerCase() : null;
    const emailStatus = emailVerification?.status || null;

    // Sem CPF nesse ponto do fluxo (a sessão roda antes de "CPF e foto") — só dá
    // pra gravar em email_verifications, que aceita cpf_digits nulo de propósito.
    // O ip_analysis não tem onde persistir sem CPF; volta só na resposta mesmo,
    // pra debug/exibição na página — quem decide o fluxo é o /api/ip normal.
    if (email) {
      recordEmailVerificationAttempt(null, email, req.params.sessionId, emailStatus, decision, emailStatus === 'Approved').catch((error) => {
        console.error('Falha ao registrar confirmação de email (sessão hospedada):', error.message);
      });
    }

    res.json({ status: decision.status, email, emailStatus, ipAnalysis });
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
      // Número do documento (RG da CNH ou "registroGeral" do RG — o cliente já
      // manda o que for aplicável em documentNumber).
      const documentNumber = String(req.body.documentNumber || '').trim() || undefined;
      const nome = String(req.body.nome || '').trim() || undefined;
      const vendorData = buildVendorData(nome, cpfDigits);

      const outcome = await performDocumentVerification({ cpfDigits, documentNumber, nome, vendorData, front, back });
      if (!outcome.blocked) {
        sessions.set(vendorData, { portrait: outcome.portrait, nome, createdAt: Date.now() });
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
    const vendorData = buildVendorData(nome, cpfDigits);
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


// Fluxo completo numa chamada só: CPF + foto entram, a Didit e o resumo completo
// saem. Faz o que o navegador faz em várias etapas (consulta de CPF, geração do
// documento em <canvas>, document → selfie) tudo no servidor, sem depender de
// nenhuma página — pensado pra outro sistema integrar direto (ver documentacao.md
// pro ciclo completo: CPF → sessão de email → foto → aqui).
//
// Desde a etapa de e-mail: exige um GET /api/sessao/:id "Approved" recente (mesmo
// email) ANTES de qualquer outra coisa — quem integra chama POST /api/cpf,
// POST /api/sessao (abre a URL retornada num navegador) e GET /api/sessao/:id
// primeiro, só depois manda o cpf+foto pra cá. O resto do ciclo (nomadpay →
// compliance → documento → selfie) continua exatamente como era.
app.post('/api/verificacao', requireBearerToken, requireApiKey, upload.single('foto'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'A foto é obrigatória.' });
    const cpfDigits = String(req.body.cpf || '').replace(/\D/g, '');
    if (cpfDigits.length !== 11) return res.status(400).json({ error: 'CPF inválido.' });

    // 0) Gate de e-mail — precisa ter passado pela sessão hospedada (POST /api/sessao
    // + GET /api/sessao/:id) antes, pra esse mesmo email, há no máximo
    // EMAIL_VERIFICATION_MAX_AGE_MINUTES.
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ error: 'Email é obrigatório.' });
    const verifiedEmail = await findVerifiedEmail(email, EMAIL_VERIFICATION_MAX_AGE_MINUTES);
    if (!verifiedEmail) {
      return res.status(403).json({
        status: 'blocked',
        reason: 'EMAIL_NAO_VERIFICADO',
        message: 'Confirme o email antes: POST /api/sessao (pega a URL, abra num navegador) e depois GET /api/sessao/:sessionId.',
      });
    }

    // 1) Consulta o CPF (mesmo gate de compliance de /api/cpf: bloqueia PEP/óbito).
    const nomadResult = await lookupCpfNomadPay(cpfDigits);
    recordCpfConsulta(cpfDigits, 'nomadpay', nomadResult.found, nomadResult.found ? nomadResult.data : nomadResult.raw)
      .catch((error) => console.error('Falha ao registrar consulta de CPF (nomadpay):', error.message));

    if (!nomadResult.found) return res.status(404).json({ success: false, message: nomadResult.message });

    const compliance = await evaluateCpfCompliance(cpfDigits, nomadResult.data);
    if (compliance.legitimuzResult) {
      const lr = compliance.legitimuzResult;
      recordCpfConsulta(cpfDigits, 'legitimuz', lr.found, lr.found ? lr.data : lr.raw)
        .catch((error) => console.error('Falha ao registrar consulta de CPF (legitimuz):', error.message));
    }
    if (compliance.blocked) {
      return res.status(403).json({ status: 'blocked', reason: compliance.reason, message: compliance.message });
    }

    // 2) Gera o documento (CNH ou RG, decidido pelos dados do CPF) a partir da foto.
    const { frenteBuffer, versoBuffer, formData, documentType, identidade } =
      await generateDocumentoImages(cpfDigits, nomadResult.data, req.file.buffer);
    const nome = formData.nome;
    const documentNumber = formData.docIdentidade || formData.registroGeral;
    const vendorData = buildVendorData(nome, cpfDigits);
    const tipo = documentType === 'rg' ? 'RG' : 'CNH';

    // 3) Documento gerado → Didit. (Checagem de IP via ip/risk/ removida do ciclo —
    // a Device & IP Analysis já vem coberta pela sessão hospedada de email.)
    const front = { buffer: frenteBuffer, mimetype: 'image/png', originalname: 'frente.png' };
    const back = { buffer: versoBuffer, mimetype: 'image/png', originalname: 'verso.png' };
    const docOutcome = await performDocumentVerification({
      cpfDigits, documentNumber, nome, vendorData, front, back, identidade,
    });
    if (docOutcome.blocked) return res.status(docOutcome.httpStatus).json({ tipo, nome, ...docOutcome.body });

    // 4) Selfie — reaproveita a MESMA foto enviada (mesmo comportamento do fluxo no
    // navegador: prova de vida + face search + face match contra o retrato extraído).
    recordVerificationFile(cpfDigits, vendorData, 'selfie', req.file.mimetype, req.file.buffer).catch((error) => {
      console.error('Falha ao registrar arquivo (selfie):', error.message);
    });
    const selfieOutcome = await performSelfieVerification({
      cpfDigits, nome, vendorData,
      selfieBuffer: req.file.buffer, selfieMimetype: req.file.mimetype, selfieOriginalname: req.file.originalname,
      portraitBuffer: docOutcome.portrait,
    });

    res.status(selfieOutcome.httpStatus).json({
      tipo, nome, ...selfieOutcome.body,
    });
  } catch (error) { next(error); }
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
if (!process.env.DEMO_API_TOKEN?.trim()) {
  console.warn(
    '⚠️  DEMO_API_TOKEN não está definida — a página de demo (public/) não vai conseguir ' +
      'autenticar nas chamadas /api/*. Crie um token com `npm run token:create -- "Demo local"` ' +
      'e coloque no .env. Ver documentacao.md.',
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
    app.listen(port, () => console.log(`Teste aberto em http://localhost:${port}`));
  })
  .catch((error) => {
    console.error('Falha ao inicializar o schema do Postgres (DATABASE_URL configurada?):', error.message);
    process.exit(1);
  });
