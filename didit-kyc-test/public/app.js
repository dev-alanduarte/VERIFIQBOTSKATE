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

// Preenchido pela etapa 1 (CPF) e usado pela etapa 2 (foto): { cpf, nome, nascimento }.
let cadastro = null;

$("cpf-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  show("cpf-result", "Consultando CPF…");
  cadastro = null;
  $("rosto-step").classList.add("locked");
  showRosto(null);
  $("rosto-result").textContent = "";
  try {
    const cpfDigits = $("cpf").value.replace(/\D/g, "");
    if (cpfDigits.length !== 11) throw new Error("CPF inválido.");

    cadastro = await request(`/api/cpf?cpf=${cpfDigits}`);
    show("cpf-result", cadastro);
    unlock("rosto-step");
  } catch (error) {
    show("cpf-result", error.data?.erro || error.data?.message || error.message, false);
  } finally {
    button.disabled = false;
  }
});

$("rosto-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  show("rosto-result", "Gerando foto 3x4…");
  showRosto(null);
  try {
    if (!cadastro) throw new Error("Consulte o CPF (etapa 1) antes.");
    const rosto = await request("/api/gerar-rosto", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nascimento: cadastro.nascimento || undefined }),
    });
    showRosto(rosto);
    show("rosto-result", { caracteristicas: rosto.caracteristicas });
  } catch (error) {
    show("rosto-result", error.data?.erro || error.data?.message || error.message, false);
  } finally {
    button.disabled = false;
  }
});
