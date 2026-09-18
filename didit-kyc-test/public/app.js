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
  for (const id of ["ip-result", "document-result", "selfie-result", "final-result"]) {
    $(id).className = "";
    $(id).textContent = "";
  }

  try {
    const cpfInput = $("cpf").value;
    const cpfDigits = cpfInput.replace(/\D/g, "");
    const fotoFile = $("foto").files?.[0];
    if (!fotoFile) throw new Error("Selecione uma foto.");

    // Consulta os dados do CPF (nome, filiação, endereço etc.)
    let apiData = null;
    try {
      apiData = await request(`/api/cpf?cpf=${cpfDigits}`);
    } catch (error) {
      // PEP ou óbito: interrompe o fluxo, não gera documento com dados de fallback.
      if (error.data?.status === "blocked") throw error;
      // outros erros (CPF não encontrado, serviço fora): segue com dados aleatórios
      // de fallback (mesmo comportamento do gerador de CNH).
    }

    show("generate-result", "Gerando documento…");
    const photoDataUrl = await fileToDataUrl(fotoFile);
    const { frenteBlob, versoBlob, formData, documentType } = await generateDocumentoImages(cpfInput, apiData, photoDataUrl);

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

$("send-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (!pendingDocumento) return;
  button.disabled = true;
  for (const id of ["ip-result", "document-result", "selfie-result", "final-result"]) {
    $(id).className = "";
    $(id).textContent = "";
  }

  try {
    const { cpfDigits, fotoFile, frenteBlob, versoBlob, formData } = pendingDocumento;

    // 1) IP — mesmo nome+CPF do documento, pra cair na mesma "conta" (vendor_data)
    // no dashboard da Didit.
    show("ip-result", "Consultando IP…");
    const ipData = await request("/api/ip", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nome: formData.nome,
        cpf: cpfDigits,
        claimedCountry: $("country").value.trim().toUpperCase(),
      }),
    });
    show("ip-result", { ip: ipData.ipAddress, status: ipData.result.status, detalhes: ipData.result.ip });
    if (ipData.result.status !== "Approved") throw new Error(`IP com status ${ipData.result.status}; fluxo interrompido.`);

    // 2) Documento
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
      throw new Error(`Documento com status ${docData.result.id_verification?.status}; fluxo interrompido.`);
    }

    // 3) Reusa a mesma foto enviada como selfie (prova de vida + face match)
    show("selfie-result", "Verificando selfie…");
    const selfieForm = new FormData();
    selfieForm.append("selfie", fotoFile, fotoFile.name || "selfie.jpg");
    selfieForm.append("cpf", cpfDigits);
    selfieForm.append("nome", formData.nome || "");
    const selfieData = await request("/api/selfie", { method: "POST", body: selfieForm });

    // 202 Accepted: Face Search encontrou uma possível duplicidade (não é erro de rede,
    // por isso request() não lançou) — mas o fluxo para aqui, sem rodar o Face Match.
    if (selfieData.status === "manual_review") {
      show("selfie-result", {
        provaDeVida: selfieData.liveness.liveness,
        faceSearch: selfieData.faceSearch,
      });
      show("final-result", `⏳ ${selfieData.message}`, false);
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
