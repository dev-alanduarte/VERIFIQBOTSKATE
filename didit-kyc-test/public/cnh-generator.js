// Geração automática do documento (CNH ou RG) a partir do CPF + foto enviados
// pelo usuário. Porta fiel de GERADORCNH/src/cnhgenerator.jsx — mesmas posições,
// moldes, fontes e proporção de corte já calibradas visualmente naquele projeto.
// Ao ajustar algo lá (posições em public/config.json, moldes, fontes), repita aqui.

// ===================== CNH =====================
const CANVAS_W = 700;
const CANVAS_H = 980;
const RENDER_SCALE = 2;

// O molde de CNH tem uma margem em branco entre "1ª HABILITAÇÃO" e
// "OBSERVAÇÕES" cujo meio cai perto de 51,94% da altura total (não 50%) —
// ver GERADORCNH/src/cnhgenerator.jsx (SPLIT_RATIO) pra como isso foi medido.
const SPLIT_RATIO = 0.5194;

// Todos os moldes em public/cnhmoldes/ foram normalizados pra "<UF>.jpg" na
// mesma resolução (1400x1960px) — mesmas coordenadas valem pra todos. SP fica
// de fora do pool de propósito (o molde não ficou bom o suficiente).
const MOLDES_LIST = [
  "AC", "AL", "AP", "BA", "CE", "DF", "MA", "MG", "MS", "MT", "PA", "PB",
  "PE", "PI", "PR", "RN", "RO", "RR", "RS", "SC", "SE",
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
  nome: { x: 131, y: 144 },
  docIdentidade: { x: 358, y: 190 },
  orgaoEmissor: { x: 529, y: 190 },
  cpf: { x: 356, y: 238 },
  dataNascimento: { x: 537, y: 238 },
  filiacao: { x: 355, y: 292 },
  registro: { x: 174, y: 465 },
  validade: { x: 364, y: 465 },
  habilitacao: { x: 520, y: 463 },
  numeroEspelho: { x: 53, y: 775 },
  numeroEspelhosegundo: { x: 63, y: 297 },
  local: { x: 213, y: 812 },
  dataEmissao: { x: 518, y: 810 },
  assinaturaEmissor: { x: 216, y: 734 },
};

const IMAGE_POSITION = { x: 10, y: 2, scale: 1, rotate: 0 };
const PHOTO_BOX = { left: 125, top: 175, width: 200, height: 240 };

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
  orgaoEmissor: { x: 198, y: 238 },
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
  texto: '"Courier New OS", "Courier New", monospace',
  espelho: '"Arial MT Pro", Arial, sans-serif',
  assinatura: '"Bimbo Trial", cursive',
  rgTexto: '"Segoe UI RG", "Segoe UI", Tahoma, Geneva, sans-serif',
};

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
const MAX_NOME_LENGTH = 33;
const truncateNome = (nome) => {
  const value = String(nome || "").trim();
  if (value.length <= MAX_NOME_LENGTH) return value;
  const sliced = value.slice(0, MAX_NOME_LENGTH);
  const lastSpace = sliced.lastIndexOf(" ");
  // Corta no fim da última palavra que couber inteira; se nem a 1ª palavra
  // couber (nome sem espaço, ou uma palavra sozinha maior que o limite),
  // cai no corte seco mesmo, não tem como preservar palavra inteira aí.
  return (lastSpace > 0 ? sliced.slice(0, lastSpace) : sliced).trimEnd();
};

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
        assinaturaIdentificado: nome,
      },
    };
  }

  const rg = d.RG && d.RG !== "SEM RESULTADO" ? d.RG : generateRandomRG();
  const emissor = `${getRandomOrgao()}/${uf}`;
  // A CNH tem sua própria UF de emissão (SIGLA_UF), que é a que define o molde.
  const ufCnh = cnh.SIGLA_UF || uf;
  const emissao =
    cnh.DATA_EMISSAO && cnh.DATA_EMISSAO !== "SEM RESULTADO" ? cnh.DATA_EMISSAO : generateRandomDate(2021, 2025);
  const habilitacao = generateRandomDate(2011, 2016);
  const espelho = generateRandomEspelho();

  return {
    documentType: "cnh",
    moldeArquivo: resolveMoldeArquivo(ufCnh),
    formData: {
      nome,
      docIdentidade: rg,
      orgaoEmissor: emissor,
      cpf: formatCpf(d.CPF || cpfInput),
      dataNascimento: d.NASC || "01/01/1990",
      filiacao: d.NOME_MAE || "NOME DA MÃE NÃO ENCONTRADO",
      registro: cnh.NUMERO_CNH || "0000000000",
      validade: "01/01/2030",
      habilitacao,
      numeroEspelho: espelho,
      numeroEspelhosegundo: espelho,
      local,
      dataEmissao: emissao,
      assinaturaEmissor: nome,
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
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_W * RENDER_SCALE;
  canvas.height = CANVAS_H * RENDER_SCALE;
  const ctx = canvas.getContext("2d");
  ctx.scale(RENDER_SCALE, RENDER_SCALE);

  const bg = await loadImage(getMoldeUrl(moldeArquivo));
  ctx.drawImage(bg, 0, 0, CANVAS_W, CANVAS_H);

  if (photoDataUrl) {
    try {
      await drawPhoto(ctx, photoDataUrl, PHOTO_BOX, IMAGE_POSITION);
    } catch (error) {
      console.warn("Não foi possível desenhar a foto no documento:", error);
    }
  }

  Object.keys(TEXT_POSITIONS).forEach((field) => {
    const pos = TEXT_POSITIONS[field];
    const value = String(formData[field] ?? "");
    if (!pos || !value) return;

    const isVertical = field === "numeroEspelho" || field === "numeroEspelhosegundo";
    const isRed = field === "registro" || field === "validade";
    const isSignature = field === "assinaturaEmissor";
    const isWrapping = field === "filiacao";

    const fontSize = isVertical ? 26 : 19;
    const fontWeight = isVertical || isSignature ? 400 : 700;
    const fontStyle = isVertical ? "italic" : "normal";
    const fontFamily = isVertical ? FONT_STACKS.espelho : isSignature ? FONT_STACKS.assinatura : FONT_STACKS.texto;

    ctx.fillStyle = isRed ? "#dc2626" : "#000000";
    ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
    ctx.textAlign = "left";

    if (isVertical) {
      // writing-mode: vertical-lr + rotate(180deg) => texto lido de baixo para cima.
      const columnHeight = ctx.measureText(value).width;
      ctx.save();
      ctx.textBaseline = "top";
      ctx.translate(pos.x, pos.y + columnHeight);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(value, 0, 0);
      ctx.restore();
    } else if (isWrapping) {
      ctx.textBaseline = "top";
      const maxWidthPx = ctx.measureText("0").width * 20;
      const lineHeight = fontSize * 1.25;
      wrapText(ctx, value, maxWidthPx).forEach((line, i) => {
        ctx.fillText(line, pos.x, pos.y + i * lineHeight);
      });
    } else if (isSignature) {
      // Fonte cursiva "trial": ancora pelo contorno real (tinta) do texto, mais
      // confiável que o baseline "top" do canvas (que usa a métrica declarada da fonte).
      const metrics = ctx.measureText(value);
      const ascent = metrics.actualBoundingBoxAscent || fontSize * 0.7;
      const leading = fontSize * 0.12;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(value, pos.x, pos.y + ascent + leading);
    } else {
      ctx.textBaseline = "top";
      ctx.fillText(value, pos.x, pos.y);
    }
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
    const fontFamily = isSignature ? FONT_STACKS.assinatura : FONT_STACKS.rgTexto;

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
      const metrics = ctx.measureText(value);
      const ascent = metrics.actualBoundingBoxAscent || fontSize * 0.7;
      const leading = fontSize * 0.12;
      ctx.font = `${fontWeight} ${fontSize + 5}px ${fontFamily}`;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(value, pos.x, pos.y + ascent + leading);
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
      document.fonts.load(`700 19px ${FONT_STACKS.texto}`),
      document.fonts.load(`italic 400 26px ${FONT_STACKS.espelho}`),
      document.fonts.load(`400 19px ${FONT_STACKS.assinatura}`),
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
