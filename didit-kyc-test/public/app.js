import { generateDocumentoImages } from "./cnh-generator.js";

// O script UMD (carregado no <head> do index.html) expõe o global "DiditSDK"
// (tudo maiúsculo) — "DiditSdk" é só uma classe exportada de dentro dele, não um
// global por si só. Sem esse destructuring, "DiditSdk is not defined".
const { DiditSdk } = window.DiditSDK;

const $ = (id) => document.getElementById(id);
const unlock = (id) => $(id).classList.remove("locked");

function show(id, value, ok = true) {
  const el = $(id);
  el.className = ok ? "ok" : "error";
  el.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

// Token da API injetado pelo servidor no HTML (ver rota "/" em server.js) — o mesmo
// mecanismo de Bearer token usado por qualquer cliente externo, só que preenchido
// automaticamente aqui pra a página de demo funcionar sem configuração manual.
async function request(url, options = {}) {
  const headers = { ...options.headers, Authorization: `Bearer ${window.API_TOKEN || ""}` };
  const response = await fetch(url, { ...options, headers });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || data.message || JSON.stringify(data));
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function formatCpf(value) {
  const digits = (value || "").replace(/\D/g, "").slice(0, 11);
  return digits
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
}

$("cpf").addEventListener("input", (event) => {
  event.target.value = formatCpf(event.target.value);
});

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Preenchido pela etapa 1 (CPF) e reaproveitado pelas etapas seguintes — email
// (pro vendor_data/metadata da sessão sair com o nome, em vez de aparecer
// "N/A"/Desconhecido no dashboard da Didit) e foto (pra gerar o documento sem
// precisar consultar o CPF de novo).
let pendingCpf = null;
// Preenchido pela etapa 2 (email) e reaproveitado no /api/ip mais adiante, que
// exige um email "Approved" recente.
let verifiedEmail = null;

$("cpf-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  show("cpf-result", "Consultando CPF…");
  pendingCpf = null;
  $("email-step").classList.add("locked");
  $("document-step").classList.add("locked");
  $("send-step").classList.add("locked");
  try {
    const cpfDigits = $("cpf").value.replace(/\D/g, "");
    if (cpfDigits.length !== 11) throw new Error("CPF inválido.");

    let apiData = null;
    try {
      apiData = await request(`/api/cpf?cpf=${cpfDigits}`);
    } catch (error) {
      // PEP ou óbito: interrompe o fluxo, não segue com dados de fallback.
      if (error.data?.status === "blocked") throw error;
      // outros erros (CPF não encontrado, serviço fora): segue com dados aleatórios
      // de fallback (mesmo comportamento do gerador de CNH lá na frente).
    }

    const nome = apiData?.data?.pessoa?.dados?.NOME;
    pendingCpf = { cpfDigits, apiData, nome };
    show("cpf-result", apiData ? { nome: nome || "(não encontrado nos dados)" } : "CPF não encontrado — vai seguir com dados de teste.");
    unlock("email-step");
  } catch (error) {
    show("cpf-result", error.message, false);
  } finally {
    button.disabled = false;
  }
});

// A sessão hospedada (Email + Device & IP Analysis no mesmo workflow, ver server.js)
// custa por chamada — sem esse cache, cada vez que a pessoa sai da tela da Didit
// sem terminar (fecha o modal, dá refresh, cai a conexão) e clica em "Verificar
// email" de novo, criaríamos e cobraríamos uma sessão nova do zero. Guardando o
// {sessionId, url} no localStorage, o mesmo clique reabre a MESMA sessão pendente
// em vez de criar outra — só cria uma nova se não houver nenhuma guardada, ou se a
// guardada já tiver expirado do lado da Didit.
const SESSION_STORAGE_KEY = "didit_onboarding_session";

function loadStoredSession() {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function saveStoredSession(session) {
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // localStorage indisponível (aba privada etc.) — sem cache, cria uma sessão
    // nova a cada tentativa; não é motivo pra quebrar o fluxo.
  }
}
function clearStoredSession() {
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    /* idem */
  }
}

async function getOrCreateSession(cpfDigits, nome) {
  const stored = loadStoredSession();
  if (stored?.url) return stored;
  const created = await request("/api/sessao", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cpf: cpfDigits, nome }),
  });
  saveStoredSession(created);
  return created;
}

// Abre o modal da Didit pra uma sessão específica e espera terminar. Cancelar
// (result.type === "cancelled") vira um erro normal aqui — de propósito NÃO
// limpamos o localStorage nesse caso, é exatamente o cenário que devolve a mesma
// sessão no próximo clique. Só uma sessão realmente expirada limpa o cache
// (ver o catch em handleVerificarEmail), pra criar uma nova de fato.
function abrirSessaoHospedada(url) {
  return new Promise((resolve, reject) => {
    DiditSdk.shared.onComplete = (result) => {
      if (result.type === "completed") return resolve();
      if (result.type === "cancelled") return reject(new Error("Verificação cancelada."));
      const error = new Error(result.error?.message || "Falha na verificação.");
      error.expired = result.error?.type === "sessionExpired";
      reject(error);
    };
    DiditSdk.shared.startVerification({ url, configuration: { closeModalOnComplete: true } });
  });
}

$("email-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  show("email-result", "Abrindo verificação…");
  try {
    if (!pendingCpf) throw new Error("Consulte o CPF (etapa 1) antes.");
    const { cpfDigits, nome } = pendingCpf;

    let session = await getOrCreateSession(cpfDigits, nome);
    try {
      await abrirSessaoHospedada(session.url);
    } catch (error) {
      if (!error.expired) throw error;
      // Sessão guardada já não vale mais do lado da Didit — descarta e tenta uma vez
      // com uma sessão nova (essa sim gera cobrança, mas só porque a anterior morreu).
      clearStoredSession();
      session = await getOrCreateSession(cpfDigits, nome);
      await abrirSessaoHospedada(session.url);
    }

    show("email-result", "Confirmando…");
    const result = await request(`/api/sessao/${session.sessionId}`);
    if (result.emailStatus !== "Approved") throw new Error(`Email com status ${result.emailStatus}.`);

    verifiedEmail = result.email;
    clearStoredSession();
    show("email-result", `✅ Email confirmado: ${result.email}`);
    unlock("document-step");
  } catch (error) {
    show("email-result", error.message, false);
  } finally {
    button.disabled = false;
  }
});

// Preenchido pela etapa 1 (gerar documento) e consumido pela etapa 2 (enviar).
// vendor_data (nome+CPF) é sempre recalculado no servidor a partir de cpfDigits/nome
// — o cliente nunca decide o vendor_data, só fornece os dados que o compõem.
let pendingDocumento = null;

$("document-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  $("preview-wrap").style.display = "none";
  show("generate-result", "Consultando CPF…");
  pendingDocumento = null;
  $("send-step").classList.add("locked");
  for (const id of ["document-result", "selfie-result", "final-result"]) {
    $(id).className = "";
    $(id).textContent = "";
  }

  try {
    if (!pendingCpf) throw new Error("Consulte o CPF (etapa 1) antes.");
    if (!verifiedEmail) throw new Error("Confirme o email (etapa 2) antes de gerar o documento.");
    const { cpfDigits, apiData } = pendingCpf;
    const fotoFile = $("foto").files?.[0];
    if (!fotoFile) throw new Error("Selecione uma foto.");

    show("generate-result", "Gerando documento…");
    const photoDataUrl = await fileToDataUrl(fotoFile);
    const { frenteBlob, versoBlob, formData, documentType } = await generateDocumentoImages(cpfDigits, apiData, photoDataUrl);

    $("preview-frente").src = URL.createObjectURL(frenteBlob);
    $("preview-verso").src = URL.createObjectURL(versoBlob);
    $("preview-wrap").style.display = "block";

    pendingDocumento = { cpfDigits, fotoFile, frenteBlob, versoBlob, formData, documentType };

    show("generate-result", { tipo: documentType === "rg" ? "RG" : "CNH", nome: formData.nome });
    unlock("send-step");
  } catch (error) {
    show("generate-result", error.message, false);
  } finally {
    button.disabled = false;
  }
});

// Foto/documento/selfie recusados não têm "corrigir e tentar de novo" — a Didit já
// consumiu aquela tentativa. O jeito de tentar de novo é escolher outra foto e gerar
// o documento de novo; o email verificado na etapa 2 continua valendo (dentro do
// prazo de EMAIL_VERIFICATION_MAX_AGE_MINUTES no servidor), não precisa repetir.
function restartFromPhoto(message) {
  pendingDocumento = null;
  $("send-step").classList.add("locked");
  $("foto").value = "";
  $("preview-wrap").style.display = "none";
  for (const id of ["document-result", "selfie-result", "final-result"]) {
    $(id).className = "";
    $(id).textContent = "";
  }
  show("generate-result", message, false);
  $("document-step").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("send-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (!pendingDocumento) return;
  button.disabled = true;
  for (const id of ["document-result", "selfie-result", "final-result"]) {
    $(id).className = "";
    $(id).textContent = "";
  }

  try {
    const { cpfDigits, fotoFile, frenteBlob, versoBlob, formData } = pendingDocumento;

    // 1) Documento (checagem de IP via ip/risk/ removida do ciclo — a Device & IP
    // Analysis já vem coberta pela sessão hospedada de email, etapa 2).
    show("document-result", "Enviando documento…");
    const docForm = new FormData();
    docForm.append("front", frenteBlob, "frente.png");
    docForm.append("back", versoBlob, "verso.png");
    docForm.append("cpf", cpfDigits);
    docForm.append("documentNumber", formData.docIdentidade || formData.registroGeral || "");
    docForm.append("nome", formData.nome || "");
    let docData;
    try {
      docData = await request("/api/document", { method: "POST", body: docForm });
    } catch (error) {
      // Documento bloqueado (ex.: POSSIBLE_DUPLICATED_USER) — recusa de conteúdo,
      // não falha técnica: reinicia a partir da foto.
      if (error.data?.status === "blocked") {
        restartFromPhoto(`❌ Foto recusada: ${error.data.message || error.message} Escolha outra foto e tente de novo.`);
        return;
      }
      throw error;
    }

    show("document-result", {
      status: docData.result.id_verification?.status,
      documento: docData.result.id_verification?.document_type,
      avisos: docData.result.id_verification?.warnings,
    });
    if (docData.result.id_verification?.status !== "Approved") {
      restartFromPhoto(`❌ Foto recusada: documento com status ${docData.result.id_verification?.status}. Escolha outra foto e tente de novo.`);
      return;
    }

    // 3) Reusa a mesma foto enviada como selfie (prova de vida + face match)
    show("selfie-result", "Verificando selfie…");
    const selfieForm = new FormData();
    selfieForm.append("selfie", fotoFile, fotoFile.name || "selfie.jpg");
    selfieForm.append("cpf", cpfDigits);
    selfieForm.append("nome", formData.nome || "");
    let selfieData;
    try {
      selfieData = await request("/api/selfie", { method: "POST", body: selfieForm });
    } catch (error) {
      // Prova de vida reprovada (400) ou rosto duplicado (409) — idem, recusa de
      // conteúdo: reinicia a partir da foto em vez de só mostrar o erro.
      restartFromPhoto(`❌ Foto recusada: ${error.data?.error || error.data?.message || error.message} Escolha outra foto e tente de novo.`);
      return;
    }

    // 202 Accepted: Face Search encontrou uma possível duplicidade (não é erro de rede,
    // por isso request() não lançou) — fluxo também reinicia a partir da foto, como
    // qualquer outra recusa de selfie, em vez de deixar o usuário parado esperando.
    if (selfieData.status === "manual_review") {
      show("selfie-result", {
        provaDeVida: selfieData.liveness.liveness,
        faceSearch: selfieData.faceSearch,
      });
      restartFromPhoto(`⏳ ${selfieData.message} Escolha outra foto e tente de novo.`);
      return;
    }

    const faceMatchStatus = selfieData.faceMatch?.face_match?.status;
    if (faceMatchStatus && faceMatchStatus !== "Approved") {
      restartFromPhoto(`❌ Foto recusada: selfie não confere com o documento (status ${faceMatchStatus}). Escolha outra foto e tente de novo.`);
      return;
    }

    show("selfie-result", {
      provaDeVida: selfieData.liveness.liveness,
      faceSearch: selfieData.faceSearch,
      comparacaoFacial: selfieData.faceMatch.face_match,
    });

    show("final-result", "✅ Enviado com sucesso! IP, documento e selfie processados pela Didit.");
  } catch (error) {
    show("final-result", `❌ Falhou: ${error.message}`, false);
  } finally {
    button.disabled = false;
  }
});
