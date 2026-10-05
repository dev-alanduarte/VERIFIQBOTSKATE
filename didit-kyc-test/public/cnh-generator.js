// Geração automática do documento (CNH ou RG) a partir do CPF + foto enviados
// pelo usuário. Porta fiel de GERADORCNH/src/cnhgenerator.jsx — mesmas posições,
// moldes, fontes e proporção de corte já calibradas visualmente naquele projeto.
// Ao ajustar algo lá (posições em public/config.json, moldes, fontes), repita aqui.

// ===================== CNH =====================
const CANVAS_W = 700;
const CANVAS_H = 980;
const RENDER_SCALE = 2;

// Frente (dados + foto) / verso (categorias + observações): vão em ~51%.
const SPLIT_RATIO = 0.51;

// Moldes em public/cnhmoldes/ "<UF>.jpg", recortados de
// GERADORCNH/public/todos os estados/ e normalizados em 1400x1960px.
const MOLDES_LIST = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT",
  "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
];
const MOLDES_DISPONIVEIS = new Set(MOLDES_LIST);

function resolveMoldeArquivo(uf) {
  const sigla = String(uf || "").toUpperCase();
  if (MOLDES_DISPONIVEIS.has(sigla)) return sigla;
  return MOLDES_LIST[Math.floor(Math.random() * MOLDES_LIST.length)];
}

const getMoldeUrl = (arquivo) => `/cnhmoldes/${arquivo}.jpg`;

// Posições calibradas (mesmas de GERADORCNH/public/config.json).
const TEXT_POSITIONS = {
  nome: { x: 72, y: 156 },
  habilitacao: { x: 556, y: 156 },
  dataNascimento: { x: 312, y: 195 },
  dataEmissao: { x: 312, y: 220 },
  validade: { x: 446, y: 220 },
  categoria: { x: 618, y: 208 },
  docIdentidade: { x: 312, y: 248 },
  cpf: { x: 312, y: 276 },
  registro: { x: 446, y: 276 },
  catHab: { x: 618, y: 272 },
  nacionalidade: { x: 312, y: 312 },
  filiacao: { x: 312, y: 350 },
  filiacaoMae: { x: 312, y: 372 },
  assinaturaPortador: { x: 88, y: 436 },
  numeroEspelho: { x: 32, y: 178 },
  numeroEspelhosegundo: { x: 32, y: 638 },
  dataCatB: { x: 270, y: 642 },
  dataCatD: { x: 542, y: 552 },
  local: { x: 118, y: 856 },
  assinaturaEmissor: { x: 530, y: 758 },
  nomeEmissor: { x: 590, y: 798 },
  cargoEmissor: { x: 590, y: 822 },
  codSeguranca: { x: 528, y: 846 },
  numeroFormulario: { x: 528, y: 862 },
};

const CNH_RED_FIELDS = new Set(["registro", "validade", "catHab"]);
const CNH_BOLD_FIELDS = new Set(["registro", "validade", "nomeEmissor", "cargoEmissor"]);
const CNH_SIGNATURE_FIELDS = new Set(["assinaturaPortador"]);
const CNH_SIGNATURE_MAX_WIDTH = { assinaturaPortador: 205, assinaturaEmissor: 210 };
const CNH_SIGNATURE_FONT = 20;
const CNH_SIGNATURE_MIN_FONT = 8;
const SIGNATURE_INK = "#2a2926";
const CNH_WRAP_FIELDS = new Set(["nomeEmissor"]);
const CNH_CENTER_FIELDS = new Set(["nomeEmissor", "cargoEmissor"]);
const CNH_FIELD_FONT_SIZES = {
  nome: 17, habilitacao: 17, dataNascimento: 17, dataEmissao: 17, validade: 17,
  categoria: 34, docIdentidade: 17, cpf: 17, registro: 17, catHab: 24,
  nacionalidade: 17, filiacao: 17, filiacaoMae: 17, local: 17,
  dataCatB: 16, dataCatD: 16, codSeguranca: 15, numeroFormulario: 15,
  numeroEspelho: 32, numeroEspelhosegundo: 32,
  nomeEmissor: 10, cargoEmissor: 9,
};

const IMAGE_POSITION = { x: 0, y: 0, scale: 1, rotate: 0 };
const PHOTO_BOX = { left: 102, top: 190, width: 164, height: 234 };
const PHOTO_BLUR = "blur(0.1px)";
const PHOTO_OPACITY = 0.75;

const cnhLayoutCache = new Map();

async function loadCnhLayout(uf) {
  const sigla = String(uf || "DF").toUpperCase();
  if (cnhLayoutCache.has(sigla)) return cnhLayoutCache.get(sigla);
  let layout = {
    textPositions: { ...TEXT_POSITIONS },
    imagePosition: { ...IMAGE_POSITION },
  };
  try {
    const mod = await import(`/cnhconfig/config${sigla}.js`);
    const cfg = mod.default || {};
    layout = {
      textPositions: { ...TEXT_POSITIONS, ...cfg.textPositions },
      imagePosition: { ...IMAGE_POSITION, ...cfg.imgPos },
    };
  } catch (error) {
    console.warn(`CNH config ${sigla} não carregou:`, error);
  }
  cnhLayoutCache.set(sigla, layout);
  return layout;
}

const DIRETORES_CNH = {
  AC: "Taynara Martins Barbosa",
  AL: "Marco Antônio de Araújo Fireman",
  AP: "Cassius Clay Lemos Carvalho",
  AM: "Marcos Jânio da Silva Costa",
  BA: "Max Adolfo Passos Mendes",
  CE: "Luciano Linhares Feijão",
  DF: "Marcu Antônio de Souza Bellini",
  ES: "Givaldo Vieira",
  GO: "Odair José Soares",
  MA: "",
  MT: "Gustavo Reis Lobo de Vasconcelos",
  MS: "Rudel Espíndola Trindade Júnior",
  MG: "José dos Passos Teixeira de Andrade",
  PA: "Renata Mirella Freitas Guimarães de Sousa Coelho",
  PB: "Isaías José Dantas Gualberto",
  PR: "Viviane da Paz Carvalho",
  PE: "Vladimir Lacerda Melquiades",
  PI: "Eslin Rebej Dias Gama",
  RJ: "Carlos Eduardo Sarmento da Costa",
  RN: "Jonielson Pereira de Oliveira",
  RS: "Isabel Cristina dos Reis Friski",
  RO: "Sandro Ricardo Rocha dos Santos",
  RR: "Antônio Diego Parente Aragão",
  SC: "Ricardo Miranda Aversa",
  SP: "Eduardo Aggio de Sá",
  SE: "Naleide de Andrade Santos",
  TO: "Hercy Ayres Rodrigues Filho",
};
const CARGO_EMISSOR = "DIRETOR GERAL";
function diretorCnh(uf) {
  return DIRETORES_CNH[String(uf || "").toUpperCase()] || "";
}
function blocoEmissorCnh(uf) {
  const nome = diretorCnh(uf);
  return {
    nomeEmissor: nome ? nome.toUpperCase() : "",
    cargoEmissor: nome ? CARGO_EMISSOR : "",
    assinaturaEmissor: String(uf || "").toUpperCase(),
  };
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function seedFromUf(uf) {
  const sigla = String(uf || "DF").toUpperCase();
  const s = `cnh-rubrica-v2:${sigla}:${diretorCnh(sigla)}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function C(a, b, c, d, e, f) {
  return [a, b, c, d, e, f];
}
function emissorRubricaSpec(uf) {
  const rnd = mulberry32(seedFromUf(uf));
  const style = Math.floor(rnd() * 9);
  const w = 72 + rnd() * 48;
  const h = 18 + rnd() * 16;
  const rotateDeg = -16 + rnd() * 30;
  const lineWidth = 1.05 + rnd() * 0.85;
  const strokes = [];
  if (style === 0) {
    strokes.push({
      move: [0, h * 0.7],
      curves: [
        C(w * 0.02, -h * 0.15, w * 0.16, -h * 0.1, w * 0.18, h * 0.55),
        C(w * 0.22, h * 1.05, w * 0.34, h * 0.05, w * 0.42, h * 0.5),
        C(w * 0.48, h * 0.95, w * 0.58, h * 0.15, w * 0.68, h * 0.48),
        C(w * 0.82, h * 0.05, w * 0.94, h * 0.55, w, h * 0.38),
      ],
    });
    strokes.push({
      move: [w * 0.2, h * 0.72],
      curves: [C(w * 0.45, h * 0.95, w * 0.7, h * 0.2, w * 0.98, h * 0.5)],
    });
  } else if (style === 1) {
    strokes.push({
      move: [w * 0.28, h * 0.2],
      curves: [
        C(w * 0.02, -h * 0.05, -w * 0.04, h * 0.95, w * 0.3, h * 0.92),
        C(w * 0.55, h * 0.9, w * 0.5, h * 0.25, w * 0.32, h * 0.42),
        C(w * 0.18, h * 0.55, w * 0.4, h * 0.7, w * 0.62, h * 0.55),
        C(w * 0.82, h * 0.35, w * 0.92, h * 0.62, w * 1.02, h * 0.48),
      ],
    });
  } else if (style === 2) {
    const p = 3 + Math.floor(rnd() * 2);
    const curves = [];
    let x = 0;
    for (let i = 0; i < p; i += 1) {
      const lw = w * (0.16 + rnd() * 0.06);
      curves.push(C(x + lw * 0.3, -h * (0.05 + rnd() * 0.2), x + lw * 0.35, h * (0.85 + rnd() * 0.2), x + lw, h * 0.55));
      x += lw * 0.85;
    }
    curves.push(C(x + 12, h * 0.1, x + 22, h * 0.95, x + 36, h * 0.4));
    strokes.push({ move: [0, h * 0.6], curves });
  } else if (style === 3) {
    strokes.push({
      move: [w * 0.08, h * 0.45],
      curves: [
        C(w * 0.08, -h * 0.2, w * 0.42, -h * 0.15, w * 0.4, h * 0.45),
        C(w * 0.38, h * 1.05, w * 0.06, h * 1.0, w * 0.12, h * 0.5),
        C(w * 0.22, h * 0.15, w * 0.55, h * 0.2, w * 0.58, h * 0.52),
        C(w * 0.72, h * 0.1, w * 0.9, h * 0.7, w * 1.05, h * 0.42),
      ],
    });
  } else if (style === 4) {
    strokes.push({
      move: [0, h * 0.35],
      curves: [
        C(w * 0.12, h * 1.05, w * 0.22, h * 0.05, w * 0.34, h * 0.62),
        C(w * 0.46, h * 1.1, w * 0.54, -h * 0.05, w * 0.68, h * 0.55),
        C(w * 0.8, h * 0.95, w * 0.9, h * 0.15, w, h * 0.5),
      ],
    });
    if (rnd() > 0.35) {
      strokes.push({
        move: [w * 0.08, h * 0.78],
        curves: [C(w * 0.4, h * 0.55, w * 0.7, h * 0.9, w * 0.97, h * 0.62)],
      });
    }
  } else if (style === 5) {
    strokes.push({
      move: [w * 0.22, h * 0.08],
      curves: [
        C(w * 0.55, -h * 0.2, w * 0.5, h * 0.55, w * 0.22, h * 0.5),
        C(-0.02 * w, h * 0.46, w * 0.05, h * 1.05, w * 0.38, h * 0.88),
        C(w * 0.7, h * 0.7, w * 0.85, h * 0.25, w * 1.04, h * 0.46),
      ],
    });
  } else if (style === 6) {
    strokes.push({
      move: [w * 0.05, h * 0.25],
      curves: [
        C(w * 0.0, h * 0.9, w * 0.25, h * 1.05, w * 0.4, h * 0.45),
        C(w * 0.52, -h * 0.05, w * 0.6, h * 0.7, w * 0.85, h * 0.4),
        C(w * 0.95, h * 0.25, w * 0.98, h * 0.55, w * 1.08, h * 0.48),
      ],
    });
  } else if (style === 7) {
    strokes.push({
      move: [0, h * 0.55],
      curves: [
        C(w * 0.15, h * 0.05, w * 0.25, h * 0.95, w * 0.4, h * 0.4),
        C(w * 0.52, -h * 0.1, w * 0.62, h * 0.9, w * 0.78, h * 0.45),
        C(w * 0.9, h * 0.15, w * 0.96, h * 0.6, w * 1.05, h * 0.4),
      ],
    });
    strokes.push({
      move: [w * 0.12, h * 0.2],
      curves: [C(w * 0.35, h * 0.85, w * 0.55, h * 0.15, w * 0.88, h * 0.7)],
    });
  } else {
    strokes.push({
      move: [0, h * 0.5],
      curves: [
        C(w * 0.08, -h * 0.25, w * 0.18, h * 1.05, w * 0.28, h * 0.5),
        C(w * 0.38, h * 0.05, w * 0.45, h * 0.7, w * 0.55, h * 0.42),
        C(w * 0.78, h * 0.08, w * 0.9, h * 0.55, w * 1.12, h * 0.36),
      ],
    });
    strokes.push({
      move: [w * 0.3, h * 0.68],
      curves: [C(w * 0.55, h * 0.85, w * 0.85, h * 0.3, w * 1.1, h * 0.52)],
    });
  }
  return { strokes, rotateDeg, lineWidth };
}
function drawEmissorRubrica(ctx, uf, x, y, ink = "#2a2926") {
  const { strokes, rotateDeg, lineWidth } = emissorRubricaSpec(uf);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((rotateDeg * Math.PI) / 180);
  ctx.strokeStyle = ink;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  strokes.forEach((stroke) => {
    ctx.beginPath();
    ctx.moveTo(stroke.move[0], stroke.move[1]);
    stroke.curves.forEach((c) => ctx.bezierCurveTo(c[0], c[1], c[2], c[3], c[4], c[5]));
    ctx.stroke();
  });
  ctx.restore();
}

// ===================== RG (Carteira de Identidade) =====================
// Usado quando a consulta não retorna nenhum registro de CNH (array "cnh"
// vazio ou sem NUMERO_CNH) — gera um RG no lugar, com molde pela UF do
// endereço. Moldes em public/rgmoldes/, normalizados pra "<UF>.jpg" (mesma
// resolução nativa em todos: 487x672px). Só falta o DF nesse conjunto.
const RG_CANVAS_W = 487;
const RG_CANVAS_H = 672;

// Molde de RG: frente/verso já vêm no mesmo arquivo com uma margem em branco
// quase centralizada — meio do vão em 332/672 = 0.494 (ver GERADORCNH).
const RG_SPLIT_RATIO = 0.494;

const RG_MOLDES_LIST = [
  "AC", "AL", "AP", "AM", "BA", "CE", "ES", "GO", "MA", "MG", "MS", "MT",
  "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE",
  "SP", "TO",
];
const RG_MOLDES_DISPONIVEIS = new Set(RG_MOLDES_LIST);

function resolveRgMoldeArquivo(uf) {
  const sigla = String(uf || "").toUpperCase();
  if (RG_MOLDES_DISPONIVEIS.has(sigla)) return sigla;
  return RG_MOLDES_LIST[Math.floor(Math.random() * RG_MOLDES_LIST.length)];
}

const getRgMoldeUrl = (arquivo) => `/rgmoldes/${arquivo}.jpg`;

// Posições calibradas (mesmas de GERADORCNH/public/config.json → rgTextPositions).
const RG_TEXT_POSITIONS = {
  nome: { x: 197, y: 131 },
  filiacao: { x: 199, y: 164 },
  dataNascimento: { x: 198, y: 212 },
  naturalidade: { x: 318, y: 212 },
  // Sempre logo abaixo de "dataNascimento" (mesmo x, +26px) — mesmo offset
  // calibrado no gerador do servidor (src/services/documentGenerator.js).
  orgaoEmissor: { x: 198, y: 234 },
  assinaturaIdentificado: { x: 204, y: 273 },
  cpf: { x: 66, y: 374 },
  registroGeral: { x: 48, y: 405 },
  local: { x: 151, y: 408 },
  dataExpedicao: { x: 242, y: 405 },
  registroCivil: { x: 46, y: 431 },
};

const RG_IMAGE_POSITION = { x: 1, y: 1, scale: 1, rotate: 0 };
const RG_PHOTO_BOX = { left: 58, top: 134, width: 128, height: 170 };

// Campo que fica muito comprido em fonte normal — a matrícula no formato
// oficial (com "Matrícula " + 9 grupos de dígitos) não cabe na largura do
// cartão em 11px, precisa da fonte compacta.
const RG_COMPACT_FIELDS = new Set(["registroCivil"]);
const RG_WRAP_MAX_PX = { nome: 340, filiacao: 175 };

// Tamanhos de fonte que fogem do padrão (11px normal / 8px compacto acima):
// "registroGeral"/"local"/"dataExpedicao" pedidos explicitamente em 10px, e
// "naturalidade" menor (linha "DATA DE NASCIMENTO / NATURALIDADE" também é
// apertada, e o valor deixou de incluir a UF, então nem precisava do tamanho
// grande padrão).
const RG_FIELD_FONT_SIZES = {
  registroGeral: 10, local: 10, dataExpedicao: 10, naturalidade: 9, dataNascimento: 10, orgaoEmissor: 9,
};

const FONT_STACKS = {
  texto: '"CnhTexto", "Arial Narrow", sans-serif',
  espelho: '"Times New Roman", Times, serif',
  assinatura: '"Dancing Script", cursive',
  rgAssinatura: '"Bimbo"',
  rgTexto: '"Segoe UI RG", "Segoe UI", Tahoma, Geneva, sans-serif',
};

const CNH_LETTER_SPACING = -0.8;
const ESPELHO_LETTER_SPACING = 0.6;
const ESPELHO_INK = "#5a554e";
const CNH_INK_COLOR = "rgba(20, 20, 20, 0.58)";
const CNH_RED_INK = "rgba(220, 38, 38, 0.92)";
const CNH_INK_BLUR = "blur(0.4px)";

const ORGAOS_EMISSORES = ["SSP", "DETRAN"];
// Só pro RG (a CNH usa ORGAOS_EMISSORES acima) — sorteado quando a NomadPay não
// tem ORGAO_EMISSOR real pra esse CPF.
const RG_ORGAOS_EMISSORES = ["SSP", "SDS", "SESP", "SEJUSP", "PC"];
function getRandomRgOrgao() {
  return RG_ORGAOS_EMISSORES[Math.floor(Math.random() * RG_ORGAOS_EMISSORES.length)];
}

// Limite de caracteres do nome no documento (CNH e RG) — por mais que a API
// devolva um nome maior, no documento (e na assinatura, que reaproveita o
// mesmo valor) só entram os primeiros 33 caracteres.
const MAX_NOME_LENGTH = 42;
const truncateNome = (nome) => {
  const value = String(nome || "").trim();
  if (value.length <= MAX_NOME_LENGTH) return value;
  const sliced = value.slice(0, MAX_NOME_LENGTH);
  const lastSpace = sliced.lastIndexOf(" ");
  return (lastSpace > 0 ? sliced.slice(0, lastSpace) : sliced).trimEnd();
};

const NOME_PARTICULAS = new Set(["de", "da", "do", "das", "dos", "e", "di", "del"]);
function formatAssinatura(nome) {
  return String(nome || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => {
      if (i > 0 && NOME_PARTICULAS.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function formatRgAssinatura(nome) {
  return String(nome || "").trim().toLowerCase();
}

function generateRandomRG() {
  const num = Math.floor(Math.random() * 10000000).toString().padStart(7, "0");
  const digito = Math.floor(Math.random() * 9);
  return `${num}${digito}`;
}

function generateRandomDate(startYear, endYear) {
  const year = Math.floor(Math.random() * (endYear - startYear + 1)) + startYear;
  const month = String(Math.floor(Math.random() * 12) + 1).padStart(2, "0");
  const day = String(Math.floor(Math.random() * 28) + 1).padStart(2, "0");
  return `${day}/${month}/${year}`;
}

function generateRandomEspelho() {
  return Math.floor(Math.random() * 10000000000).toString().padStart(10, "0");
}

function getRandomOrgao() {
  return ORGAOS_EMISSORES[Math.floor(Math.random() * ORGAOS_EMISSORES.length)];
}

function firstValue(obj, keys, fallback = "") {
  for (const key of keys) {
    const value = obj?.[key];
    if (value != null && String(value).trim() && String(value).trim() !== "SEM RESULTADO") {
      return String(value).trim();
    }
  }
  return fallback;
}

function addYearsMinusOneDay(dateStr, years) {
  const match = String(dateStr).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return "";
  const date = new Date(Number(match[3]) + years, Number(match[2]) - 1, Number(match[1]));
  date.setDate(date.getDate() - 1);
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${date.getFullYear()}`;
}

function formatNaturalidade(d, endereco, ufCnh) {
  const raw = firstValue(
    d,
    ["NATURALIDADE", "CIDADE_NASCIMENTO", "MUNICIPIO_NASCIMENTO", "NASC_CIDADE"],
    endereco?.CIDADE || "",
  );
  if (!raw) return ufCnh || "";
  const upper = raw.toUpperCase().replace(/\s+/g, " ").trim();
  if (upper.includes("/")) return upper;
  const ufNasc = firstValue(d, ["UF_NASCIMENTO", "NATURALIDADE_UF"], ufCnh);
  const city = upper.replace(/\s*-\s*[A-Z]{2}$/, "");
  return ufNasc ? `${city}/${ufNasc}` : city;
}

function parseCategorias(cnh) {
  const raw = firstValue(cnh, ["CATEGORIA", "CAT", "CATEGORIA_ATUAL", "CAT_HAB", "CATEGORIAS"], "B");
  const letters = [...new Set(String(raw).toUpperCase().replace(/[^A-E]/g, "").split(""))];
  const categoria = letters[letters.length - 1] || "B";
  const catHab = letters[0] || categoria;
  return { categoria, catHab, letters };
}

function nacionalidadeFrom(d) {
  return String(d.SEXO || "").toUpperCase().startsWith("F") ? "BRASILEIRA" : "BRASILEIRO";
}

function formatCpf(value) {
  const digits = (value || "").replace(/\D/g, "").slice(0, 11);
  return digits
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
}

// Matrícula de Registro Civil (padrão CNSC/CRC): cartório(6).acervo(2)
// .serviço(2).ano(4).livro-tipo(1).livro(5).folha(3).termo(7).DV(2). Não vem
// da API — só um número com aparência real, ancorado no ano de nascimento.
function generateRandomRegistroCivil(anoReferencia) {
  const cartorio = String(Math.floor(Math.random() * 900000) + 100000);
  const acervo = "01";
  const servico = "55"; // 55 = registro de nascimento
  const ano = anoReferencia || String(1970 + Math.floor(Math.random() * 40));
  const tipoLivro = "1";
  const livro = String(Math.floor(Math.random() * 99999) + 1).padStart(5, "0");
  const folha = String(Math.floor(Math.random() * 999) + 1).padStart(3, "0");
  const termo = String(Math.floor(Math.random() * 9999999) + 1).padStart(7, "0");
  const dv = String(Math.floor(Math.random() * 100)).padStart(2, "0");
  return `Matrícula ${cartorio}.${acervo}.${servico}.${ano}.${tipoLivro}.${livro}.${folha}.${termo}.${dv}`;
}

// Monta os dados do documento a partir da resposta da consulta de CPF (ou de
// valores aleatórios de fallback quando a API não retorna algo). Decide
// CNH x RG do mesmo jeito que o GERADORCNH: sem registro de CNH vira RG.
export function buildDocumentData(cpfInput, apiData) {
  const p = apiData?.data?.pessoa;
  const d = p?.dados || {};
  const cnh = p?.cnh?.[0] || {};
  const nome = truncateNome(d.NOME || "NOME NÃO ENCONTRADO");
  const endereco = p?.enderecos?.[0];
  const uf = endereco?.UF || "DF";
  const local = endereco ? `${endereco.CIDADE} - ${uf}` : "BRASÍLIA - DF";

  const temCnh = Boolean(cnh.NUMERO_CNH && cnh.NUMERO_CNH !== "SEM RESULTADO");

  if (!temCnh) {
    const anoNascimento = d.NASC && d.NASC !== "SEM RESULTADO" ? d.NASC.split("/")[2] : null;
    return {
      documentType: "rg",
      moldeArquivo: resolveRgMoldeArquivo(uf),
      formData: {
        nome,
        filiacao: d.NOME_MAE || "NOME DA MÃE NÃO ENCONTRADO",
        dataNascimento: d.NASC && d.NASC !== "SEM RESULTADO" ? d.NASC : "01/01/1990",
        naturalidade: endereco ? endereco.CIDADE : "BRASÍLIA", // só a cidade, sem "- UF"
        orgaoEmissor:
          d.ORGAO_EMISSOR && d.ORGAO_EMISSOR !== "SEM RESULTADO" ? d.ORGAO_EMISSOR : getRandomRgOrgao(),
        cpf: formatCpf(d.CPF || cpfInput),
        registroGeral: d.RG && d.RG !== "SEM RESULTADO" ? d.RG : generateRandomRG(),
        local: uf, // no RG esse campo é só a UF (ex.: "SP"), não "CIDADE - UF"
        dataExpedicao: generateRandomDate(2017, 2022),
        registroCivil: generateRandomRegistroCivil(anoNascimento),
        assinaturaIdentificado: formatRgAssinatura(nome),
      },
    };
  }

  const rg = d.RG && d.RG !== "SEM RESULTADO" ? d.RG : generateRandomRG();
  const emissor = `${getRandomOrgao()}/${uf}`;
  const ufCnh = cnh.SIGLA_UF || uf;
  const nasc = firstValue(d, ["NASC"], "01/01/1990");
  const naturalidade = formatNaturalidade(d, endereco, ufCnh);
  const emissao = firstValue(cnh, ["DATA_EMISSAO"], generateRandomDate(2021, 2025));
  const validade = firstValue(cnh, ["DATA_VALIDADE", "VALIDADE"], addYearsMinusOneDay(emissao, 10) || "01/01/2030");
  const habilitacao = firstValue(
    cnh,
    ["DATA_PRIMEIRA_HABILITACAO", "PRIMEIRA_HABILITACAO", "DATA_HABILITACAO"],
    generateRandomDate(2011, 2016),
  );
  const { categoria, catHab, letters } = parseCategorias(cnh);
  const espelho = generateRandomEspelho();
  const mae = firstValue(d, ["NOME_MAE", "NOME_DA_MAE", "MAE"], "NOME DA MÃE NÃO ENCONTRADO");
  const localCnh = endereco ? `${String(endereco.CIDADE).toUpperCase()}, ${ufCnh}` : "BRASÍLIA, DF";

  return {
    documentType: "cnh",
    moldeArquivo: resolveMoldeArquivo(ufCnh),
    formData: {
      nome,
      docIdentidade: `${rg} ${emissor}`,
      cpf: formatCpf(d.CPF || cpfInput),
      dataNascimento: naturalidade ? `${nasc} ${naturalidade}` : nasc,
      filiacao: mae,
      registro: cnh.NUMERO_CNH || "0000000000",
      validade,
      habilitacao,
      categoria: "",
      catHab,
      nacionalidade: nacionalidadeFrom(d),
      numeroEspelho: espelho,
      numeroEspelhosegundo: espelho,
      local: localCnh,
      dataEmissao: emissao,
      dataCatB: letters.includes("B") ? validade : "",
      dataCatD: letters.includes("D") ? validade : "",
      assinaturaPortador: formatAssinatura(nome),
      ...blocoEmissorCnh(ufCnh),
      codSeguranca: String(Math.floor(10000000000 + Math.random() * 90000000000)),
      numeroFormulario: `${ufCnh}${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`,
    },
  };
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function signatureHandFeel(text) {
  let h = 0;
  for (const ch of String(text)) h = (h * 33 + ch.charCodeAt(0)) >>> 0;
  const deg = -2.2 - (h % 11) / 10;
  return {
    rotate: (deg * Math.PI) / 180,
    scaleX: 0.97 + (h % 7) / 100,
    scaleY: 0.93 + ((h >> 4) % 9) / 100,
  };
}

function drawHandSignature(ctx, value, x, y, fontFamily, fontSize) {
  const signed = formatAssinatura(value);
  const feel = signatureHandFeel(signed);
  ctx.save();
  ctx.fillStyle = SIGNATURE_INK;
  ctx.font = `normal 700 ${fontSize}px ${fontFamily}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.translate(x, y);
  ctx.rotate(feel.rotate);
  ctx.scale(feel.scaleX, feel.scaleY);
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;
  ctx.lineWidth = Math.max(0.6, fontSize * 0.045);
  ctx.strokeStyle = SIGNATURE_INK;
  ctx.strokeText(signed, 0, 0);
  ctx.fillText(signed, 0, 0);
  ctx.restore();
}

function fitSignatureSize(ctx, text, fontFamily, maxWidth, weight = 700, maxSize = CNH_SIGNATURE_FONT) {
  let size = maxSize;
  while (size > CNH_SIGNATURE_MIN_FONT) {
    ctx.font = `normal ${weight} ${size}px ${fontFamily}`;
    if (ctx.measureText(text).width <= maxWidth) return size;
    size -= 0.25;
  }
  ctx.font = `normal ${weight} ${CNH_SIGNATURE_MIN_FONT}px ${fontFamily}`;
  return CNH_SIGNATURE_MIN_FONT;
}

function fitCnhSignatureSize(ctx, text, fontFamily, maxWidth) {
  return fitSignatureSize(ctx, text, fontFamily, maxWidth, 700, CNH_SIGNATURE_FONT);
}

function wrapText(ctx, text, maxWidth) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  words.forEach((word) => {
    const test = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  });
  if (line) lines.push(line);
  return lines;
}

function measureCnhText(ctx, text) {
  if (!text) return 0;
  let width = 0;
  for (const ch of text) width += ctx.measureText(ch).width;
  return width + CNH_LETTER_SPACING * Math.max(0, [...text].length - 1);
}

function fillCnhText(ctx, text, x, y, strokeWidth = 0) {
  let cx = x;
  for (const ch of text) {
    if (strokeWidth > 0) {
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;
      ctx.lineWidth = strokeWidth;
      ctx.strokeStyle = ctx.fillStyle;
      ctx.strokeText(ch, cx, y);
    }
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + CNH_LETTER_SPACING;
  }
}

function measureEspelhoText(ctx, text) {
  if (!text) return 0;
  let width = 0;
  for (const ch of text) width += ctx.measureText(ch).width;
  return width + ESPELHO_LETTER_SPACING * Math.max(0, [...text].length - 1);
}

function fillEspelhoText(ctx, text, x, y) {
  let cx = x;
  for (const ch of text) {
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + ESPELHO_LETTER_SPACING;
  }
}

function wrapCnhText(ctx, text, maxWidth) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  words.forEach((word) => {
    const test = line ? `${line} ${word}` : word;
    if (line && measureCnhText(ctx, test) > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  });
  if (line) lines.push(line);
  return lines;
}

// Desenha a foto (replica position: absolute + transform: translate/scale/rotate
// + object-fit: cover) numa caixa/posição/transform dados.
async function drawPhoto(ctx, photoDataUrl, box, imgPos) {
  const photo = await loadImage(photoDataUrl);
  const centerX = box.left + box.width / 2;
  const centerY = box.top + box.height / 2;

  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.translate(imgPos.x, imgPos.y);
  ctx.scale(imgPos.scale, imgPos.scale);
  ctx.rotate((imgPos.rotate * Math.PI) / 180);

  ctx.beginPath();
  ctx.rect(-box.width / 2, -box.height / 2, box.width, box.height);
  ctx.clip();
  ctx.filter = PHOTO_BLUR;
  ctx.globalAlpha = PHOTO_OPACITY;

  const boxRatio = box.width / box.height;
  const imgRatio = photo.width / photo.height;
  let drawW, drawH;
  if (imgRatio > boxRatio) {
    drawH = box.height;
    drawW = drawH * imgRatio;
  } else {
    drawW = box.width;
    drawH = drawW / imgRatio;
  }
  ctx.drawImage(photo, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

// Desenha o documento de CNH inteiro (fundo + foto + textos) num canvas 700x980 (x2).
async function renderDocumentoCanvas(formData, moldeArquivo, photoDataUrl) {
  const { textPositions, imagePosition } = await loadCnhLayout(moldeArquivo);
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_W * RENDER_SCALE;
  canvas.height = CANVAS_H * RENDER_SCALE;
  const ctx = canvas.getContext("2d");
  ctx.scale(RENDER_SCALE, RENDER_SCALE);

  const bg = await loadImage(getMoldeUrl(moldeArquivo));
  ctx.drawImage(bg, 0, 0, CANVAS_W, CANVAS_H);

  if (photoDataUrl) {
    try {
      await drawPhoto(ctx, photoDataUrl, PHOTO_BOX, imagePosition);
    } catch (error) {
      console.warn("Não foi possível desenhar a foto no documento:", error);
    }
  }

  Object.keys(textPositions).forEach((field) => {
    const pos = textPositions[field];
    const value = String(formData[field] ?? "");
    if (!pos || !value) return;

    const isVertical = field === "numeroEspelho" || field === "numeroEspelhosegundo";
    const isRed = CNH_RED_FIELDS.has(field);
    const isSignature = CNH_SIGNATURE_FIELDS.has(field);
    const isWrapping = CNH_WRAP_FIELDS.has(field);
    const isEmissorRubrica = field === "assinaturaEmissor";
    const isCenter = CNH_CENTER_FIELDS.has(field);

    const fontSize = isSignature ? CNH_SIGNATURE_FONT : (CNH_FIELD_FONT_SIZES[field] || 14);
    const fontWeight = CNH_BOLD_FIELDS.has(field) ? 700 : 400;
    const fontFamily = isSignature
      ? FONT_STACKS.assinatura
      : isVertical
        ? FONT_STACKS.espelho
        : FONT_STACKS.texto;
    const strokeWidth = 0;

    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.filter = CNH_INK_BLUR;
    ctx.fillStyle = isVertical ? ESPELHO_INK : isRed ? CNH_RED_INK : CNH_INK_COLOR;
    ctx.font = `normal ${fontWeight} ${fontSize}px ${fontFamily}`;
    ctx.textAlign = isCenter ? "center" : "left";

    if (isVertical) {
      const columnHeight = measureEspelhoText(ctx, value);
      ctx.save();
      ctx.textBaseline = "top";
      ctx.translate(pos.x, pos.y + columnHeight);
      ctx.rotate(-Math.PI / 2);
      fillEspelhoText(ctx, value, 0, 0);
      ctx.restore();
    } else if (isEmissorRubrica) {
      drawEmissorRubrica(ctx, value, pos.x, pos.y, SIGNATURE_INK);
    } else if (isWrapping) {
      ctx.textBaseline = "top";
      const maxWidthPx = field === "nomeEmissor" ? 210 : 300;
      const lineHeight = fontSize * 1.15;
      wrapCnhText(ctx, value, maxWidthPx).forEach((line, i) => {
        if (isCenter) ctx.fillText(line, pos.x, pos.y + i * lineHeight);
        else fillCnhText(ctx, line, pos.x, pos.y + i * lineHeight, strokeWidth);
      });
    } else if (isSignature) {
      const maxWidth = CNH_SIGNATURE_MAX_WIDTH[field] ?? 205;
      const fitted = fitCnhSignatureSize(ctx, value, fontFamily, maxWidth);
      ctx.font = `normal 700 ${fitted}px ${fontFamily}`;
      const metrics = ctx.measureText(value);
      const ascent = metrics.actualBoundingBoxAscent || fitted * 0.7;
      const leading = fitted * 0.12;
      drawHandSignature(ctx, value, pos.x, pos.y + ascent + leading, fontFamily, fitted);
    } else if (isCenter) {
      ctx.textBaseline = "top";
      ctx.fillText(value, pos.x, pos.y);
    } else {
      ctx.textBaseline = "top";
      fillCnhText(ctx, value, pos.x, pos.y, strokeWidth);
    }
    ctx.restore();
  });

  return canvas;
}

// Halo suave ("vidro fosco") atrás dos campos de texto do RG, sem borrar o
// próprio glifo — se borrasse o texto inteiro (ctx.filter = blur()), a média
// do blur dilui a opacidade do núcleo da letra e o texto fica "desbotado".
// shadowBlur cria uma sombra borrada atrás do texto enquanto o fillText em
// si continua 100% nítido/opaco por cima, igual ao efeito feito no server
// (halo borrado + camada nítida por cima).
const RG_TEXT_HALO_BLUR_PX = 3;
const RG_TEXT_HALO_COLOR = "#33382a";

// Contorno reforçando o fillText pra engordar o traço da letra (fica mais
// "forte"/denso) — fillText sozinho, em fonte pequena (8-11px), fica fino
// demais. Mantido em 0 pra bater com a tonalidade mais fina dos campos
// impressos de referência (ex.: "XXXXXXXXXXXXX" do campo DNI no molde) — com
// reforço o texto gerado ficava sensivelmente mais grosso/escuro que o resto
// do molde.
const RG_TEXT_STROKE_PX = 0;

// Cor dos campos impressos/datilografados do RG (tudo exceto a assinatura).
// Preto puro (#000000) fica denso/artificial demais perto do resto do molde —
// medindo o "XXXXXXXXXXXXX" de referência (campo DNI) a tinta impressa lá é um
// cinza-oliva envelhecido (~rgb(70,78,56)), não preto sólido.
const RG_TEXT_COLOR = "#33382a";

// Mesma lógica de renderDocumentoCanvas, mas pro molde de RG: resolução
// nativa do molde (487x672), campos, fonte (Segoe UI RG) e caixa de foto próprios.
//
// Diferente da CNH (molde já em alta resolução nativa, 1400x1960 = 700x980 *
// RENDER_SCALE — 1 px do molde bate com 1 px do canvas, sem reamostragem), o
// molde do RG é só 487x672. Se o texto fosse desenhado direto num canvas 2x
// (como antes), o fundo saía borrado pela ampliação do canvas e o texto saía
// nítido — de perto fica visivelmente "mais limpo" que o resto do documento
// (ex.: comparado com o "XXXXXXXXXXXXXXX" impresso no próprio molde). Por
// isso aqui desenhamos tudo — fundo, foto e texto — num rascunho na
// resolução nativa do molde e só depois ampliamos o composto inteiro de uma
// vez: texto e fundo passam pela mesma reamostragem e ficam com a mesma
// "textura" de pixel.
async function renderRgDocumentoCanvas(formData, moldeArquivo, photoDataUrl) {
  const draft = document.createElement("canvas");
  draft.width = RG_CANVAS_W;
  draft.height = RG_CANVAS_H;
  const ctx = draft.getContext("2d");

  const bg = await loadImage(getRgMoldeUrl(moldeArquivo));
  ctx.drawImage(bg, 0, 0, RG_CANVAS_W, RG_CANVAS_H);

  if (photoDataUrl) {
    try {
      await drawPhoto(ctx, photoDataUrl, RG_PHOTO_BOX, RG_IMAGE_POSITION);
    } catch (error) {
      console.warn("Não foi possível desenhar a foto no RG:", error);
    }
  }

  ctx.save();
  ctx.shadowColor = RG_TEXT_HALO_COLOR;
  ctx.shadowBlur = RG_TEXT_HALO_BLUR_PX;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;

  Object.keys(RG_TEXT_POSITIONS).forEach((field) => {
    const pos = RG_TEXT_POSITIONS[field];
    const value = String(formData[field] ?? "");
    if (!pos || !value) return;

    const isSignature = field === "assinaturaIdentificado";
    const isWrapping = field === "filiacao" || field === "nome";

    const fontSize = RG_FIELD_FONT_SIZES[field] ?? (RG_COMPACT_FIELDS.has(field) ? 8 : 11);
    const fontWeight = isSignature ? 400 : 700;
    const fontFamily = isSignature ? FONT_STACKS.rgAssinatura : FONT_STACKS.rgTexto;

    ctx.fillStyle = isSignature ? "#000000" : RG_TEXT_COLOR;
    ctx.strokeStyle = isSignature ? "#000000" : RG_TEXT_COLOR;
    ctx.shadowColor = isSignature ? "#000000" : RG_TEXT_HALO_COLOR;
    ctx.lineWidth = isSignature ? 0 : RG_TEXT_STROKE_PX;
    ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    ctx.textAlign = "left";

    if (isWrapping) {
      ctx.textBaseline = "top";
      const maxWidthPx = RG_WRAP_MAX_PX[field] ?? 250;
      const lineHeight = fontSize * 1.2;
      wrapText(ctx, value, maxWidthPx).forEach((line, i) => {
        if (ctx.lineWidth > 0) ctx.strokeText(line, pos.x, pos.y + i * lineHeight);
        ctx.fillText(line, pos.x, pos.y + i * lineHeight);
      });
    } else if (isSignature) {
      const signed = formatRgAssinatura(value);
      const maxSize = 22;
      const fitted = fitSignatureSize(ctx, signed, fontFamily, 200, 400, maxSize);
      ctx.font = `normal 400 ${fitted}px ${fontFamily}`;
      const metrics = ctx.measureText(signed);
      const ascent = metrics.actualBoundingBoxAscent || fitted * 0.7;
      const leading = fontSize * 0.12;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(signed, pos.x, pos.y + ascent + leading);
    } else {
      ctx.textBaseline = "top";
      if (ctx.lineWidth > 0) ctx.strokeText(value, pos.x, pos.y);
      ctx.fillText(value, pos.x, pos.y);
    }
  });

  ctx.restore();

  // Amplia o rascunho inteiro (fundo + foto + texto) de uma vez só, igual o
  // molde sozinho era ampliado antes — mesma reamostragem pra tudo.
  const canvas = document.createElement("canvas");
  canvas.width = RG_CANVAS_W * RENDER_SCALE;
  canvas.height = RG_CANVAS_H * RENDER_SCALE;
  canvas.getContext("2d").drawImage(draft, 0, 0, canvas.width, canvas.height);

  return canvas;
}

function cropCanvasHalf(sourceCanvas, half, splitRatio = 0.5) {
  const splitY = Math.round(sourceCanvas.height * splitRatio);
  const topHeight = splitY;
  const bottomHeight = sourceCanvas.height - splitY;
  const height = half === "bottom" ? bottomHeight : topHeight;

  const halfCanvas = document.createElement("canvas");
  halfCanvas.width = sourceCanvas.width;
  halfCanvas.height = height;

  const ctx = halfCanvas.getContext("2d");
  const sy = half === "bottom" ? splitY : 0;
  ctx.drawImage(sourceCanvas, 0, sy, sourceCanvas.width, height, 0, 0, sourceCanvas.width, height);
  return halfCanvas;
}

function canvasToBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

// Diferente do GERADORCNH (onde essas fontes já aparecem num preview em HTML/CSS
// visível na tela, o que faz o navegador baixá-las sozinho), aqui nada na página usa
// @font-face declarado em fonts.css — então o navegador nunca chega a buscar os
// arquivos, e o canvas cai silenciosamente numa fonte genérica. `document.fonts.ready`
// só espera fontes que já foram *pedidas*; pedimos explicitamente antes de desenhar.
async function ensureFontsLoaded() {
  if (!document.fonts) return;
  try {
    await Promise.all([
      document.fonts.load(`400 19px ${FONT_STACKS.texto}`),
      document.fonts.load(`400 32px ${FONT_STACKS.espelho}`),
      document.fonts.load(`700 19px ${FONT_STACKS.assinatura}`),
      document.fonts.load(`400 22px ${FONT_STACKS.rgAssinatura}`),
      document.fonts.load(`700 11px ${FONT_STACKS.rgTexto}`),
    ]);
  } catch (error) {
    console.warn("Falha ao pré-carregar fontes customizadas do documento:", error);
  }
  await document.fonts.ready;
}

// Gera o documento (CNH ou RG, decidido pelos dados do CPF) a partir da foto
// enviada, corta na proporção certa pra cada tipo e retorna
// { frenteBlob, versoBlob, formData, documentType } prontos para envio.
export async function generateDocumentoImages(cpfInput, apiData, photoDataUrl) {
  await ensureFontsLoaded();

  const { documentType, moldeArquivo, formData } = buildDocumentData(cpfInput, apiData);

  const isRg = documentType === "rg";
  const fullCanvas = isRg
    ? await renderRgDocumentoCanvas(formData, moldeArquivo, photoDataUrl)
    : await renderDocumentoCanvas(formData, moldeArquivo, photoDataUrl);
  const splitRatio = isRg ? RG_SPLIT_RATIO : SPLIT_RATIO;

  const frenteCanvas = cropCanvasHalf(fullCanvas, "top", splitRatio);
  const versoCanvas = cropCanvasHalf(fullCanvas, "bottom", splitRatio);

  const [frenteBlob, versoBlob] = await Promise.all([canvasToBlob(frenteCanvas), canvasToBlob(versoCanvas)]);

  return { frenteBlob, versoBlob, formData, documentType };
}
