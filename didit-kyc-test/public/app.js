import { generateDocumentoImages } from "./cnh-generator.js";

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
    const error = new Error(data.error || data.erro || data.message || JSON.stringify(data));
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

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function showRosto(rosto) {
  const wrap = $("rosto-wrap");
  const img = $("rosto-preview");
  if (!rosto?.url) {
    wrap.style.display = "none";
    img.removeAttribute("src");
    return;
  }
  img.src = rosto.url;
  wrap.style.display = "";
}

// Preenchido pela etapa 1 (CPF) e reaproveitado pelas etapas seguintes — questionário
// (pro vendor_data/metadata da sessão sair com o nome, em vez de aparecer
// "N/A"/Desconhecido no dashboard da Didit) e foto (pra gerar o documento sem
// precisar consultar o CPF de novo).
let pendingCpf = null;
// Preenchido pela etapa 2 (questionário respondido com SIM) — libera a etapa do
// documento.
let questionarioAprovado = false;

// Sem isso, um simples F5 (ex.: depois de atualizar o app.js) apaga pendingCpf e
// questionarioAprovado da memória — e como abrir o questionário cria uma sessão
// PAGA na Didit, isso fazia recomeçar do zero (nova sessão) mesmo sendo o
// MESMO CPF já verificado minutos antes. Guardando os dois no localStorage, um
// refresh reaproveita a verificação ainda válida em vez de forçar outra sessão.
const PENDING_STORAGE_KEY = "didit_pending_verification";

function savePending() {
  try {
    localStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify({ pendingCpf, questionarioAprovado }));
  } catch {
    // localStorage indisponível — sem cache, cada refresh recomeça do zero; não é
    // motivo pra quebrar o fluxo.
  }
}
function restorePending() {
  try {
    const raw = localStorage.getItem(PENDING_STORAGE_KEY);
    if (!raw) return;
    const stored = JSON.parse(raw);
    if (!stored?.pendingCpf) return;

    pendingCpf = stored.pendingCpf;
    questionarioAprovado = stored.questionarioAprovado === true;
    $("cpf").value = formatCpf(pendingCpf.cpfDigits);
    show("cpf-result", { nome: pendingCpf.nome || "(não encontrado nos dados)" });
    unlock("questionario-step");
    if (questionarioAprovado) {
      show("questionario-result", "✅ Questionário respondido: SIM");
      showRosto(pendingCpf.rosto);
      if (pendingCpf.rosto?.url) unlock("document-step");
    } else if (loadStoredSession()?.sessionId) {
      // Já tinha aberto a verificação antes do refresh — mostra o botão de
      // confirmar direto, em vez de fazer clicar em "Abrir verificação" nada à toa
      // (isso reabriria a MESMA sessão salva, não criaria uma nova, mas evita a aba
      // extra).
      show("questionario-result", 'Questionário pendente de antes do reload. Se já respondeu, clique em "Já respondi — confirmar".');
      $("questionario-confirm-button").style.display = "";
    }
  } catch {
    /* idem */
  }
}
function clearPending() {
  pendingCpf = null;
  questionarioAprovado = false;
  showRosto(null);
  try {
    localStorage.removeItem(PENDING_STORAGE_KEY);
  } catch {
    /* idem */
  }
}

restorePending();

$("cpf-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  show("cpf-result", "Consultando CPF…");
  clearPending();
  $("questionario-step").classList.add("locked");
  $("document-step").classList.add("locked");
  $("send-step").classList.add("locked");
  showRosto(null);
  try {
    const cpfDigits = $("cpf").value.replace(/\D/g, "");
    if (cpfDigits.length !== 11) throw new Error("CPF inválido.");

    const apiData = await request(`/api/cpf?cpf=${cpfDigits}`);
    const dados = apiData?.data?.pessoa?.dados || {};
    const nome = dados.NOME;

    pendingCpf = { cpfDigits, apiData, nome };
    savePending();
    show("cpf-result", { nome: nome || "(não encontrado nos dados)" });
    unlock("questionario-step");
  } catch (error) {
    show("cpf-result", error.data?.erro || error.data?.message || error.message, false);
  } finally {
    button.disabled = false;
  }
});

// A sessão hospedada (Questionnaire + Device & IP Analysis no mesmo workflow, ver server.js)
// custa por chamada — sem esse cache, cada vez que a pessoa sai da tela da Didit
// sem terminar (fecha o modal, dá refresh, cai a conexão) e clica em "Abrir
// questionário" de novo, criaríamos e cobraríamos uma sessão nova do zero. Guardando o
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

// Em vez do modal embutido do SDK da Didit, abre a sessão hospedada numa aba nova
// (algumas verificações — câmera, etc. — não funcionam bem dentro do iframe do
// modal em localhost). Sem callback de conclusão de uma aba separada, quem confirma
// que terminou é a pessoa mesmo, clicando em "Já respondi" — que aí sim consulta
// o status real da sessão em GET /api/sessao/:id.
$("questionario-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  show("questionario-result", "Abrindo questionário em nova aba…");
  try {
    if (!pendingCpf) throw new Error("Consulte o CPF (etapa 1) antes.");
    const { cpfDigits, nome } = pendingCpf;

    const session = await getOrCreateSession(cpfDigits, nome);
    window.open(session.url, "_blank", "noopener");
    show("questionario-result", 'Responda o questionário na aba que abriu e depois clique em "Já respondi — confirmar".');
    $("questionario-confirm-button").style.display = "";
  } catch (error) {
    show("questionario-result", error.message, false);
  } finally {
    button.disabled = false;
  }
});

async function gerarRostoDoCadastro() {
  const dados = pendingCpf?.apiData?.data?.pessoa?.dados || {};
  const nascimento = dados.NASC && dados.NASC !== "SEM RESULTADO" ? dados.NASC : undefined;
  const sexoBruto = dados.SEXO && dados.SEXO !== "SEM RESULTADO" ? String(dados.SEXO).trim() : undefined;
  const sexo = /^(f|m|i|feminino|masculino|indefinido|mulher|homem)$/i.test(sexoBruto || "")
    ? sexoBruto
    : undefined;
  const rosto = await request("/api/gerar-rosto", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nascimento, sexo }),
  });
  pendingCpf = { ...pendingCpf, rosto };
  savePending();
  showRosto(rosto);
  return rosto;
}
$("questionario-confirm-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  show("questionario-result", "Confirmando…");
  try {
    const stored = loadStoredSession();
    if (!stored?.sessionId) throw new Error('Nenhum questionário pendente. Clique em "Abrir questionário" antes.');

    const result = await request(`/api/sessao/${stored.sessionId}`);
    if (result.motivo === "PENDENTE") {
      throw new Error(`Questionário ainda não respondido (status ${result.questionarioStatus || "pendente"}).`);
    }
    if (!result.aprovado) {
      clearStoredSession();
      const mensagens = {
        SEM_RESPOSTA: "Nenhuma opção foi marcada.",
        RESPONDEU_NAO: "A resposta foi NÃO.",
      };
      throw new Error(`${mensagens[result.motivo] || `Questionário com status ${result.questionarioStatus}.`} Clique em "Abrir questionário" pra responder de novo.`);
    }

    questionarioAprovado = true;
    savePending();
    show("questionario-result", "✅ Questionário respondido: SIM. Gerando foto 3x4…");

    const rosto = pendingCpf.rosto?.url ? pendingCpf.rosto : await gerarRostoDoCadastro();
    // Só descarta a sessão da Didit depois da foto — se a OpenAI falhar, o mesmo
    // clique em "Já respondi" tenta de novo sem criar outra sessão paga.
    clearStoredSession();
    $("questionario-confirm-button").style.display = "none";
    show("questionario-result", {
      resposta: result.resposta,
      caracteristicas: rosto.caracteristicas,
    });
    unlock("document-step");
  } catch (error) {
    show("questionario-result", error.data?.erro || error.data?.message || error.message, false);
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
  show("generate-result", "Gerando documento…");
  pendingDocumento = null;
  $("send-step").classList.add("locked");
  for (const id of ["document-result", "selfie-result", "final-result"]) {
    $(id).className = "";
    $(id).textContent = "";
  }

  try {
    if (!pendingCpf) throw new Error("Consulte o CPF (etapa 1) antes.");
    if (!questionarioAprovado) throw new Error("Responda o questionário (etapa 2) antes de gerar o documento.");
    if (!pendingCpf.rosto?.url) throw new Error("A foto 3x4 ainda não foi gerada.");
    const { cpfDigits, apiData, rosto } = pendingCpf;

    show("generate-result", "Gerando documento…");
    const fotoRes = await fetch(rosto.url);
    const fotoBlob = await fotoRes.blob();
    const photoDataUrl = await blobToDataUrl(fotoBlob);
    const { frenteBlob, versoBlob, formData, documentType } = await generateDocumentoImages(cpfDigits, apiData, photoDataUrl);

    $("preview-frente").src = URL.createObjectURL(frenteBlob);
    $("preview-verso").src = URL.createObjectURL(versoBlob);
    $("preview-wrap").style.display = "block";

    pendingDocumento = {
      cpfDigits,
      fotoBlob,
      frenteBlob,
      versoBlob,
      formData,
      documentType,
    };

    show("generate-result", { tipo: documentType === "rg" ? "RG" : "CNH", nome: formData.nome });
    unlock("send-step");
  } catch (error) {
    show("generate-result", error.message, false);
  } finally {
    button.disabled = false;
  }
});

$("send-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (!pendingDocumento) return;
  button.disabled = true;
  for (const id of ["document-result", "selfie-result", "final-result"]) {
    $(id).className = "";
    $(id).textContent = "";
  }

  try {
    const { cpfDigits, fotoBlob, frenteBlob, versoBlob, formData } = pendingDocumento;

    // 1) Documento (checagem de IP via ip/risk/ removida do ciclo — a Device & IP
    // Analysis já vem coberta pela sessão hospedada do questionário, etapa 2).
    show("document-result", "Enviando documento…");
    const docForm = new FormData();
    docForm.append("front", frenteBlob, "frente.png");
    docForm.append("back", versoBlob, "verso.png");
    docForm.append("cpf", cpfDigits);
    docForm.append("documentNumber", formData.docIdentidade || formData.registroGeral || "");
    docForm.append("nome", formData.nome || "");
    const docData = await request("/api/document", { method: "POST", body: docForm });

    show("document-result", {
      status: docData.result.id_verification?.status,
      documento: docData.result.id_verification?.document_type,
      avisos: docData.result.id_verification?.warnings,
    });
    if (docData.result.id_verification?.status !== "Approved") {
      throw new Error(`Documento com status ${docData.result.id_verification?.status}.`);
    }

    // 3) Reusa a mesma foto enviada como selfie (prova de vida + face match)
    show("selfie-result", "Verificando selfie…");
    const selfieForm = new FormData();
    selfieForm.append("selfie", fotoBlob, "selfie.jpg");
    selfieForm.append("cpf", cpfDigits);
    selfieForm.append("nome", formData.nome || "");
    // Qualquer erro aqui (prova de vida reprovada, rosto duplicado etc.) só mostra
    // o erro e encerra — não reinicia nem pede outra foto.
    const selfieData = await request("/api/selfie", { method: "POST", body: selfieForm });

    // 202 Accepted: Face Search encontrou uma possível duplicidade (não é erro de
    // rede, por isso request() não lançou) — mostra o resultado e encerra.
    if (selfieData.status === "manual_review") {
      show("selfie-result", {
        provaDeVida: selfieData.liveness.liveness,
        faceSearch: selfieData.faceSearch,
      });
      throw new Error(selfieData.message);
    }

    const faceMatchStatus = selfieData.faceMatch?.face_match?.status;
    if (faceMatchStatus && faceMatchStatus !== "Approved") {
      throw new Error(`Selfie não confere com o documento (status ${faceMatchStatus}).`);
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
