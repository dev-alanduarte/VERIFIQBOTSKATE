// Geração automática do documento (CNH ou RG) a partir do CPF + foto — porta
// server-side (node-canvas) de `public/cnh-generator.js`, que por sua vez é porta
// fiel de GERADORCNH/src/cnhgenerator.jsx. Mesmas posições/moldes/fontes/proporção
// de corte já calibradas visualmente lá. Ajustar algo em qualquer um dos três
// exige repetir nos outros dois — não tem import cruzado de propósito (o do
// navegador roda em <canvas> do DOM, este roda em node-canvas, sem DOM).
import { createCanvas, loadImage, registerFont } from 'canvas';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { blocoEmissorCnh, drawEmissorRubrica } from '../cnhEmissor.js';

const PUBLIC_DIR = path.join(process.cwd(), 'public');

// ===================== Fontes =====================
// Uma chamada registerFont() por combinação (arquivo, weight, style) — precisa
// bater com o que `ctx.font` pede mais abaixo. Ao contrário do navegador (que
// carrega @font-face sob demanda), aqui é registro único no boot do processo.
registerFont(path.join(PUBLIC_DIR, 'fonts/fontescnh/ArialNarrow-Regular.ttf'), {
  family: 'CnhTexto', weight: '400',
});
registerFont(path.join(PUBLIC_DIR, 'fonts/fontescnh/ArialNarrow-Bold.ttf'), {
  family: 'CnhTexto', weight: '700',
});
registerFont(path.join(PUBLIC_DIR, 'fonts/fontescnh/arial-mt-pro.otf'), {
  family: 'Arial MT Pro', weight: '400', style: 'normal',
});
[
  '/System/Library/Fonts/Supplemental/Times New Roman.ttf',
  '/Library/Fonts/Times New Roman.ttf',
].some((timesPath) => {
  if (!fs.existsSync(timesPath)) return false;
  registerFont(timesPath, { family: 'Times New Roman', weight: '400', style: 'normal' });
  return true;
});
registerFont(path.join(PUBLIC_DIR, 'fonts/fontescnh/DancingScript-Regular.ttf'), {
  family: 'Dancing Script', weight: '400',
});
registerFont(path.join(PUBLIC_DIR, 'fonts/fontescnh/DancingScript-Regular.ttf'), {
  family: 'Dancing Script', weight: '700',
});
registerFont(path.join(PUBLIC_DIR, 'fonts/fontescnh/bimbo-trial.ttf'), {
  family: 'Bimbo', weight: '400',
});
registerFont(path.join(PUBLIC_DIR, 'fonts/fontescnh/bimbo-trial.ttf'), {
  family: 'Bimbo Trial', weight: '400',
});
registerFont(path.join(PUBLIC_DIR, 'fonts/fontesrg/Segoe UI Bold.ttf'), {
  family: 'Segoe UI RG', weight: '700',
});
registerFont(path.join(PUBLIC_DIR, 'fonts/fontesrg/tahoma-regular.ttf'), {
  family: 'Tahoma RG', weight: '400',
});
registerFont(path.join(PUBLIC_DIR, 'fonts/fontesrg/tahoma-bold.ttf'), {
  family: 'Tahoma RG', weight: '700',
});

// ===================== CNH =====================
const CANVAS_W = 700;
const CANVAS_H = 980;
const RENDER_SCALE = 2;

// Molde novo (SENATRAN): frente até a assinatura do portador; verso começa na
// grade de categorias. O vão cai perto de 51% da altura.
const SPLIT_RATIO = 0.51;

// Moldes em public/cnhmoldes/ "<UF>.jpg", recortados de
// GERADORCNH/public/todos os estados/ e normalizados em 1400x1960px.
const MOLDES_LIST = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT',
  'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
];
const MOLDES_DISPONIVEIS = new Set(MOLDES_LIST);

function resolveMoldeArquivo(uf) {
  const sigla = String(uf || '').toUpperCase();
  if (MOLDES_DISPONIVEIS.has(sigla)) return sigla;
  return MOLDES_LIST[Math.floor(Math.random() * MOLDES_LIST.length)];
}

const getMoldePath = (arquivo) => path.join(PUBLIC_DIR, 'cnhmoldes', `${arquivo}.jpg`);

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

const CNH_RED_FIELDS = new Set(['registro', 'validade', 'catHab']);
const CNH_BOLD_FIELDS = new Set(['registro', 'validade', 'nomeEmissor', 'cargoEmissor']);
const CNH_SIGNATURE_FIELDS = new Set(['assinaturaPortador']);
const CNH_SIGNATURE_MAX_WIDTH = { assinaturaPortador: 205, assinaturaEmissor: 210 };
const CNH_WRAP_FIELDS = new Set(['nomeEmissor']);
const CNH_CENTER_FIELDS = new Set(['nomeEmissor', 'cargoEmissor']);
const CNH_SIGNATURE_FONT = 20;
const CNH_SIGNATURE_MIN_FONT = 8;
const SIGNATURE_INK = '#2a2926';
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
const PHOTO_BLUR = 'blur(0.1px)';
const PHOTO_OPACITY = 0.75;

const CNH_CONFIG_DIR = path.join(process.cwd(), 'GERADORCNH', 'public', 'cnhconfig');
const cnhLayoutCache = new Map();

async function loadCnhLayout(uf) {
  const sigla = String(uf || 'DF').toUpperCase();
  if (cnhLayoutCache.has(sigla)) return cnhLayoutCache.get(sigla);
  let layout = {
    textPositions: { ...TEXT_POSITIONS },
    imagePosition: { ...IMAGE_POSITION },
  };
  const file = path.join(CNH_CONFIG_DIR, `config${sigla}.js`);
  try {
    const mod = await import(pathToFileURL(file).href);
    const cfg = mod.default || {};
    layout = {
      textPositions: { ...TEXT_POSITIONS, ...cfg.textPositions },
      imagePosition: { ...IMAGE_POSITION, ...cfg.imgPos },
    };
  } catch (error) {
    console.warn(`CNH config ${sigla} não carregou (${file}):`, error.message);
  }
  cnhLayoutCache.set(sigla, layout);
  return layout;
}

// ===================== RG (Carteira de Identidade) =====================
const RG_CANVAS_W = 487;
const RG_CANVAS_H = 672;
export const RG_SPLIT_RATIO = 0.494;
// 3x leva o RG a ~1461px de largura, mesma faixa da CNH (1400px) — a Didit
// dava resolution_score ~66 pro RG em 2x (974px) e não classificava o documento.
const RG_RENDER_SCALE = 3;

const RG_MOLDES_LIST = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT',
  'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE',
  'SP', 'TO',
];
const RG_MOLDES_DISPONIVEIS = new Set(RG_MOLDES_LIST);

function resolveRgMoldeArquivo(uf) {
  const sigla = String(uf || '').toUpperCase();
  if (RG_MOLDES_DISPONIVEIS.has(sigla)) return sigla;
  return RG_MOLDES_LIST[Math.floor(Math.random() * RG_MOLDES_LIST.length)];
}

const getRgMoldePath = (arquivo) => path.join(PUBLIC_DIR, 'rgmoldes', `${arquivo}.jpg`);

// Posição de texto/foto calibrada por estado (mesmos valores de
// GERADORCNH/public/rgconfig/config<UF>.js, gerados visualmente lá) — cada
// molde de RG tem o texto impresso em coordenadas ligeiramente diferentes,
// por isso não dá pra usar um único conjunto de posições pra todos os UFs.
// Chaveado pelo MESMO valor que `resolveRgMoldeArquivo()` devolve (o molde
// realmente sorteado/usado), não pelo UF real da pessoa.
const RG_LAYOUT_BY_UF = {
  AC: {
    textPositions: {
      nome: { x: 197, y: 121 },
      filiacao: { x: 198, y: 154 },
      dataNascimento: { x: 198, y: 209 },
      naturalidade: { x: 320, y: 210 },
      assinaturaIdentificado: { x: 249, y: 275 },
      cpf: { x: 65, y: 374 },
      registroGeral: { x: 46, y: 401 },
      local: { x: 153, y: 402 },
      dataExpedicao: { x: 241, y: 402 },
      registroCivil: { x: 47, y: 429 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  AL: {
    textPositions: {
      nome: { x: 198, y: 120 },
      filiacao: { x: 199, y: 152 },
      dataNascimento: { x: 198, y: 208 },
      naturalidade: { x: 320, y: 209 },
      assinaturaIdentificado: { x: 245, y: 273 },
      cpf: { x: 66, y: 374 },
      registroGeral: { x: 47, y: 402 },
      local: { x: 151, y: 402 },
      dataExpedicao: { x: 241, y: 402 },
      registroCivil: { x: 47, y: 431 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  AM: {
    textPositions: {
      nome: { x: 197, y: 120 },
      filiacao: { x: 198, y: 152 },
      dataNascimento: { x: 197, y: 208 },
      naturalidade: { x: 318, y: 209 },
      assinaturaIdentificado: { x: 241, y: 276 },
      cpf: { x: 66, y: 373 },
      registroGeral: { x: 47, y: 402 },
      local: { x: 150, y: 402 },
      dataExpedicao: { x: 240, y: 402 },
      registroCivil: { x: 47, y: 429 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  AP: {
    textPositions: {
      nome: { x: 199, y: 121 },
      filiacao: { x: 199, y: 153 },
      dataNascimento: { x: 199, y: 208 },
      naturalidade: { x: 320, y: 209 },
      assinaturaIdentificado: { x: 248, y: 273 },
      cpf: { x: 66, y: 374 },
      registroGeral: { x: 47, y: 402 },
      local: { x: 150, y: 401 },
      dataExpedicao: { x: 240, y: 401 },
      registroCivil: { x: 47, y: 430 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  BA: {
    textPositions: {
      nome: { x: 196, y: 120 },
      filiacao: { x: 197, y: 151 },
      dataNascimento: { x: 197, y: 206 },
      naturalidade: { x: 317, y: 207 },
      assinaturaIdentificado: { x: 253, y: 270 },
      cpf: { x: 67, y: 374 },
      registroGeral: { x: 47, y: 401 },
      local: { x: 150, y: 401 },
      dataExpedicao: { x: 240, y: 401 },
      registroCivil: { x: 47, y: 430 },
    },
    imagePosition: { x: 0, y: 0, scale: 1, rotate: 0 },
  },
  CE: {
    textPositions: {
      nome: { x: 197, y: 120 },
      filiacao: { x: 197, y: 153 },
      dataNascimento: { x: 197, y: 208 },
      naturalidade: { x: 317, y: 210 },
      assinaturaIdentificado: { x: 246, y: 273 },
      cpf: { x: 67, y: 374 },
      registroGeral: { x: 47, y: 401 },
      local: { x: 151, y: 402 },
      dataExpedicao: { x: 241, y: 401 },
      registroCivil: { x: 47, y: 432 },
    },
    imagePosition: { x: 0, y: 1, scale: 1, rotate: 0 },
  },
  ES: {
    textPositions: {
      nome: { x: 197, y: 119 },
      filiacao: { x: 198, y: 151 },
      dataNascimento: { x: 198, y: 206 },
      naturalidade: { x: 318, y: 206 },
      assinaturaIdentificado: { x: 247, y: 271 },
      cpf: { x: 66, y: 374 },
      registroGeral: { x: 47, y: 401 },
      local: { x: 149, y: 402 },
      dataExpedicao: { x: 240, y: 402 },
      registroCivil: { x: 47, y: 430 },
    },
    imagePosition: { x: 0, y: 1, scale: 1, rotate: 0 },
  },
  GO: {
    textPositions: {
      nome: { x: 198, y: 120 },
      filiacao: { x: 199, y: 152 },
      dataNascimento: { x: 199, y: 207 },
      naturalidade: { x: 318, y: 208 },
      assinaturaIdentificado: { x: 245, y: 270 },
      cpf: { x: 67, y: 378 },
      registroGeral: { x: 47, y: 406 },
      local: { x: 152, y: 407 },
      dataExpedicao: { x: 241, y: 405 },
      registroCivil: { x: 47, y: 433 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  MA: {
    textPositions: {
      nome: { x: 198, y: 119 },
      filiacao: { x: 198, y: 150 },
      dataNascimento: { x: 198, y: 207 },
      naturalidade: { x: 318, y: 208 },
      assinaturaIdentificado: { x: 241, y: 276 },
      cpf: { x: 67, y: 378 },
      registroGeral: { x: 47, y: 405 },
      local: { x: 151, y: 406 },
      dataExpedicao: { x: 241, y: 405 },
      registroCivil: { x: 47, y: 435 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  MG: {
    textPositions: {
      nome: { x: 195, y: 118 },
      filiacao: { x: 196, y: 149 },
      dataNascimento: { x: 196, y: 205 },
      naturalidade: { x: 317, y: 206 },
      assinaturaIdentificado: { x: 212, y: 269 },
      cpf: { x: 66, y: 372 },
      registroGeral: { x: 47, y: 400 },
      local: { x: 151, y: 399 },
      dataExpedicao: { x: 241, y: 400 },
      registroCivil: { x: 48, y: 430 },
    },
    imagePosition: { x: -1, y: -1, scale: 1, rotate: 0 },
  },
  MS: {
    textPositions: {
      nome: { x: 198, y: 120 },
      filiacao: { x: 198, y: 151 },
      dataNascimento: { x: 199, y: 207 },
      naturalidade: { x: 319, y: 208 },
      assinaturaIdentificado: { x: 251, y: 270 },
      cpf: { x: 66, y: 378 },
      registroGeral: { x: 46, y: 405 },
      local: { x: 151, y: 404 },
      dataExpedicao: { x: 242, y: 405 },
      registroCivil: { x: 47, y: 434 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  MT: {
    textPositions: {
      nome: { x: 196, y: 120 },
      filiacao: { x: 197, y: 151 },
      dataNascimento: { x: 196, y: 207 },
      naturalidade: { x: 317, y: 207 },
      assinaturaIdentificado: { x: 241, y: 276 },
      cpf: { x: 66, y: 373 },
      registroGeral: { x: 47, y: 400 },
      local: { x: 150, y: 400 },
      dataExpedicao: { x: 242, y: 399 },
      registroCivil: { x: 47, y: 432 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  PA: {
    textPositions: {
      nome: { x: 197, y: 122 },
      filiacao: { x: 198, y: 154 },
      dataNascimento: { x: 198, y: 207 },
      naturalidade: { x: 319, y: 207 },
      assinaturaIdentificado: { x: 250, y: 270 },
      cpf: { x: 66, y: 373 },
      registroGeral: { x: 46, y: 404 },
      local: { x: 149, y: 404 },
      dataExpedicao: { x: 240, y: 404 },
      registroCivil: { x: 47, y: 432 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  PB: {
    textPositions: {
      nome: { x: 197, y: 124 },
      filiacao: { x: 198, y: 156 },
      dataNascimento: { x: 198, y: 207 },
      naturalidade: { x: 318, y: 207 },
      assinaturaIdentificado: { x: 241, y: 276 },
      cpf: { x: 65, y: 373 },
      registroGeral: { x: 47, y: 400 },
      local: { x: 150, y: 401 },
      dataExpedicao: { x: 241, y: 400 },
      registroCivil: { x: 47, y: 428 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  PE: {
    textPositions: {
      nome: { x: 198, y: 124 },
      filiacao: { x: 198, y: 156 },
      dataNascimento: { x: 199, y: 207 },
      naturalidade: { x: 319, y: 207 },
      assinaturaIdentificado: { x: 252, y: 272 },
      cpf: { x: 66, y: 372 },
      registroGeral: { x: 47, y: 400 },
      local: { x: 150, y: 400 },
      dataExpedicao: { x: 242, y: 400 },
      registroCivil: { x: 47, y: 428 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  PI: {
    textPositions: {
      nome: { x: 197, y: 125 },
      filiacao: { x: 197, y: 156 },
      dataNascimento: { x: 198, y: 207 },
      naturalidade: { x: 319, y: 208 },
      assinaturaIdentificado: { x: 247, y: 271 },
      cpf: { x: 67, y: 372 },
      registroGeral: { x: 47, y: 400 },
      local: { x: 151, y: 400 },
      dataExpedicao: { x: 241, y: 400 },
      registroCivil: { x: 47, y: 432 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  PR: {
    textPositions: {
      nome: { x: 197, y: 126 },
      filiacao: { x: 197, y: 157 },
      dataNascimento: { x: 198, y: 207 },
      naturalidade: { x: 318, y: 208 },
      assinaturaIdentificado: { x: 241, y: 276 },
      cpf: { x: 66, y: 372 },
      registroGeral: { x: 47, y: 399 },
      local: { x: 151, y: 401 },
      dataExpedicao: { x: 241, y: 399 },
      registroCivil: { x: 47, y: 428 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  RJ: {
    textPositions: {
      nome: { x: 195, y: 118 },
      filiacao: { x: 195, y: 149 },
      dataNascimento: { x: 195, y: 205 },
      naturalidade: { x: 316, y: 205 },
      assinaturaIdentificado: { x: 252, y: 269 },
      cpf: { x: 67, y: 372 },
      registroGeral: { x: 47, y: 400 },
      local: { x: 150, y: 400 },
      dataExpedicao: { x: 240, y: 398 },
      registroCivil: { x: 47, y: 432 },
    },
    imagePosition: { x: -2, y: -1, scale: 1, rotate: 0 },
  },
  RN: {
    textPositions: {
      nome: { x: 197, y: 124 },
      filiacao: { x: 197, y: 156 },
      dataNascimento: { x: 198, y: 207 },
      naturalidade: { x: 318, y: 208 },
      assinaturaIdentificado: { x: 253, y: 271 },
      cpf: { x: 67, y: 372 },
      registroGeral: { x: 46, y: 400 },
      local: { x: 151, y: 399 },
      dataExpedicao: { x: 241, y: 400 },
      registroCivil: { x: 48, y: 429 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  RO: {
    textPositions: {
      nome: { x: 197, y: 126 },
      filiacao: { x: 197, y: 158 },
      dataNascimento: { x: 197, y: 208 },
      naturalidade: { x: 318, y: 208 },
      assinaturaIdentificado: { x: 254, y: 271 },
      cpf: { x: 67, y: 372 },
      registroGeral: { x: 47, y: 400 },
      local: { x: 152, y: 400 },
      dataExpedicao: { x: 241, y: 400 },
      registroCivil: { x: 47, y: 428 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  RR: {
    textPositions: {
      nome: { x: 198, y: 126 },
      filiacao: { x: 198, y: 158 },
      dataNascimento: { x: 198, y: 208 },
      naturalidade: { x: 319, y: 209 },
      assinaturaIdentificado: { x: 249, y: 271 },
      cpf: { x: 67, y: 373 },
      registroGeral: { x: 46, y: 400 },
      local: { x: 151, y: 400 },
      dataExpedicao: { x: 242, y: 400 },
      registroCivil: { x: 49, y: 430 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
  RS: {
    textPositions: {
      nome: { x: 196, y: 116 },
      filiacao: { x: 196, y: 148 },
      dataNascimento: { x: 196, y: 203 },
      naturalidade: { x: 316, y: 204 },
      assinaturaIdentificado: { x: 241, y: 276 },
      cpf: { x: 66, y: 372 },
      registroGeral: { x: 47, y: 401 },
      local: { x: 151, y: 401 },
      dataExpedicao: { x: 241, y: 400 },
      registroCivil: { x: 47, y: 428 },
    },
    imagePosition: { x: 0, y: -3, scale: 1, rotate: 0 },
  },
  SC: {
    textPositions: {
      nome: { x: 198, y: 124 },
      filiacao: { x: 199, y: 157 },
      dataNascimento: { x: 199, y: 206 },
      naturalidade: { x: 320, y: 207 },
      assinaturaIdentificado: { x: 255, y: 271 },
      cpf: { x: 67, y: 372 },
      registroGeral: { x: 47, y: 400 },
      local: { x: 152, y: 401 },
      dataExpedicao: { x: 241, y: 400 },
      registroCivil: { x: 47, y: 432 },
    },
    imagePosition: { x: 2, y: 0, scale: 1, rotate: 0 },
  },
  SE: {
    textPositions: {
      nome: { x: 196, y: 122 },
      filiacao: { x: 197, y: 153 },
      dataNascimento: { x: 197, y: 204 },
      naturalidade: { x: 317, y: 205 },
      assinaturaIdentificado: { x: 252, y: 268 },
      cpf: { x: 66, y: 372 },
      registroGeral: { x: 47, y: 400 },
      local: { x: 151, y: 401 },
      dataExpedicao: { x: 242, y: 400 },
      registroCivil: { x: 47, y: 432 },
    },
    imagePosition: { x: -1, y: -2, scale: 1, rotate: 0 },
  },
  SP: {
    textPositions: {
      nome: { x: 197, y: 119 },
      filiacao: { x: 198, y: 151 },
      dataNascimento: { x: 198, y: 207 },
      naturalidade: { x: 319, y: 208 },
      assinaturaIdentificado: { x: 255, y: 271 },
      cpf: { x: 66, y: 372 },
      registroGeral: { x: 46, y: 401 },
      local: { x: 151, y: 399 },
      dataExpedicao: { x: 240, y: 399 },
      registroCivil: { x: 47, y: 429 },
    },
    imagePosition: { x: 0, y: 0, scale: 1, rotate: 0 },
  },
  TO: {
    textPositions: {
      nome: { x: 197, y: 125 },
      filiacao: { x: 198, y: 156 },
      dataNascimento: { x: 198, y: 207 },
      naturalidade: { x: 318, y: 210 },
      assinaturaIdentificado: { x: 249, y: 271 },
      cpf: { x: 66, y: 372 },
      registroGeral: { x: 47, y: 400 },
      local: { x: 151, y: 401 },
      dataExpedicao: { x: 242, y: 399 },
      registroCivil: { x: 47, y: 427 },
    },
    imagePosition: { x: 1, y: 1, scale: 1, rotate: 0 },
  },
};

// "ÓRGÃO EXPEDIDOR" fica sempre logo abaixo de "DATA DE NASCIMENTO" no molde
// (mesmo x, ~26px de distância verticalmente — calibrado visualmente comparando
// com o rótulo já impresso no molde), então deriva a posição de cada UF a partir
// da de dataNascimento já calibrada, em vez de repetir mais um par x/y em cada
// bloco acima.
const RG_ORGAO_EMISSOR_Y_OFFSET = 22;
Object.values(RG_LAYOUT_BY_UF).forEach((layout) => {
  const dn = layout.textPositions.dataNascimento;
  if (dn) layout.textPositions.orgaoEmissor = { x: dn.x, y: dn.y + RG_ORGAO_EMISSOR_Y_OFFSET };
});

const RG_PHOTO_BOX = { left: 58, top: 134, width: 128, height: 170 };

const RG_COMPACT_FIELDS = new Set(['registroCivil']);
const RG_WRAP_MAX_PX = { nome: 340, filiacao: 175 };
const RG_FIELD_FONT_SIZES = {
  registroGeral: 10, local: 10, dataExpedicao: 10, naturalidade: 9, dataNascimento: 10, orgaoEmissor: 9,
};

const FONT_STACKS = {
  texto: '"CnhTexto"',
  espelho: '"Times New Roman", Times, serif',
  assinatura: '"Dancing Script"',
  rgAssinatura: '"Bimbo"',
  rgTexto: '"Segoe UI RG"',
};

const CNH_LETTER_SPACING = -0.8;
const ESPELHO_LETTER_SPACING = 0.6;
const ESPELHO_INK = '#5a554e';
const CNH_INK_COLOR = 'rgba(20, 20, 20, 0.58)';
const CNH_RED_INK = 'rgba(220, 38, 38, 0.92)';
const CNH_INK_BLUR = 'blur(0.4px)';

const ORGAOS_EMISSORES = ['SSP', 'DETRAN'];
// Só pro RG (a CNH usa ORGAOS_EMISSORES acima) — sorteado quando a NomadPay não
// tem ORGAO_EMISSOR real pra esse CPF.
const RG_ORGAOS_EMISSORES = ['SSP', 'SDS', 'SESP', 'SEJUSP', 'PC'];

const MAX_NOME_LENGTH = 42;
const truncateNome = (nome) => {
  const value = String(nome || '').trim();
  if (value.length <= MAX_NOME_LENGTH) return value;
  const sliced = value.slice(0, MAX_NOME_LENGTH);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 0 ? sliced.slice(0, lastSpace) : sliced).trimEnd();
};

const NOME_PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'di', 'del']);
function formatAssinatura(nome) {
  return String(nome || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => {
      if (i > 0 && NOME_PARTICULAS.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function formatRgAssinatura(nome) {
  return String(nome || '').trim().toLowerCase();
}

function generateRandomRG() {
  const num = Math.floor(Math.random() * 10000000).toString().padStart(7, '0');
  const digito = Math.floor(Math.random() * 9);
  return `${num}${digito}`;
}

// document_number da Didit neste RG: 6–13 dígitos, sem ponto/hífen (NNNNNN…N).
function formatRgDocumentoNumber(valor) {
  let digits = String(valor ?? '').replace(/\D/g, '');
  while (digits.length < 9) digits += String(Math.floor(Math.random() * 9) + 1);
  return digits.slice(0, 13);
}

function generateRandomDate(startYear, endYear) {
  const year = Math.floor(Math.random() * (endYear - startYear + 1)) + startYear;
  const month = String(Math.floor(Math.random() * 12) + 1).padStart(2, '0');
  const day = String(Math.floor(Math.random() * 28) + 1).padStart(2, '0');
  return `${day}/${month}/${year}`;
}

function generateRandomEspelho() {
  return Math.floor(Math.random() * 10000000000).toString().padStart(10, '0');
}

function getRandomOrgao() {
  return ORGAOS_EMISSORES[Math.floor(Math.random() * ORGAOS_EMISSORES.length)];
}

function getRandomRgOrgao() {
  return RG_ORGAOS_EMISSORES[Math.floor(Math.random() * RG_ORGAOS_EMISSORES.length)];
}

function firstValue(obj, keys, fallback = '') {
  for (const key of keys) {
    const value = obj?.[key];
    if (value != null && String(value).trim() && String(value).trim() !== 'SEM RESULTADO') {
      return String(value).trim();
    }
  }
  return fallback;
}

const RG_NOMES_MAE = [
  'MARIA', 'ANA', 'FRANCISCA', 'ANTONIA', 'ADRIANA', 'JULIANA', 'MARCIA',
  'FERNANDA', 'PATRICIA', 'ALINE', 'SANDRA', 'CLAUDIA', 'APARECIDA', 'TEREZINHA',
];
const RG_SOBRENOMES = [
  'SILVA', 'SANTOS', 'OLIVEIRA', 'SOUZA', 'PEREIRA', 'LIMA', 'FERREIRA',
  'COSTA', 'RODRIGUES', 'ALMEIDA', 'NASCIMENTO', 'ARAUJO', 'CARVALHO', 'GOMES',
];

function generateNomeMae(nomeFilho) {
  const partes = String(nomeFilho || '').toUpperCase().split(/\s+/).filter(Boolean);
  const sobrenome = partes.length >= 2 ? partes[partes.length - 1] : RG_SOBRENOMES[Math.floor(Math.random() * RG_SOBRENOMES.length)];
  const primeiro = RG_NOMES_MAE[Math.floor(Math.random() * RG_NOMES_MAE.length)];
  const meioOpts = RG_SOBRENOMES.filter((s) => s !== sobrenome);
  const meio = meioOpts[Math.floor(Math.random() * meioOpts.length)];
  return `${primeiro} ${meio} ${sobrenome}`;
}

function resolveNomeMae(d, nomeFilho) {
  const real = firstValue(d, ['NOME_MAE', 'NOME_DA_MAE', 'MAE'], '');
  return real || generateNomeMae(nomeFilho);
}

function addYearsMinusOneDay(dateStr, years) {
  const match = String(dateStr).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return '';
  const date = new Date(Number(match[3]) + years, Number(match[2]) - 1, Number(match[1]));
  date.setDate(date.getDate() - 1);
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${date.getFullYear()}`;
}

function formatNaturalidade(d, endereco, ufCnh) {
  const raw = firstValue(
    d,
    ['NATURALIDADE', 'CIDADE_NASCIMENTO', 'MUNICIPIO_NASCIMENTO', 'NASC_CIDADE'],
    endereco?.CIDADE || '',
  );
  if (!raw) return ufCnh || '';
  const upper = raw.toUpperCase().replace(/\s+/g, ' ').trim();
  if (upper.includes('/')) return upper;
  const ufNasc = firstValue(d, ['UF_NASCIMENTO', 'NATURALIDADE_UF'], ufCnh);
  const city = upper.replace(/\s*-\s*[A-Z]{2}$/, '');
  return ufNasc ? `${city}/${ufNasc}` : city;
}

function parseCategorias(cnh) {
  const raw = firstValue(cnh, ['CATEGORIA', 'CAT', 'CATEGORIA_ATUAL', 'CAT_HAB', 'CATEGORIAS'], 'B');
  const letters = [...new Set(String(raw).toUpperCase().replace(/[^A-E]/g, '').split(''))];
  const categoria = letters[letters.length - 1] || 'B';
  const catHab = letters[0] || categoria;
  return { categoria, catHab, letters };
}

function nacionalidadeFrom(d) {
  return String(d.SEXO || '').toUpperCase().startsWith('F') ? 'BRASILEIRA' : 'BRASILEIRO';
}

function formatCpf(value) {
  const digits = (value || '').replace(/\D/g, '').slice(0, 11);
  return digits
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
}

function generateRandomRegistroCivil(anoReferencia) {
  const cartorio = String(Math.floor(Math.random() * 900000) + 100000);
  const acervo = '01';
  const servico = '55';
  const ano = anoReferencia || String(1970 + Math.floor(Math.random() * 40));
  const tipoLivro = '1';
  const livro = String(Math.floor(Math.random() * 99999) + 1).padStart(5, '0');
  const folha = String(Math.floor(Math.random() * 999) + 1).padStart(3, '0');
  const termo = String(Math.floor(Math.random() * 9999999) + 1).padStart(7, '0');
  const dv = String(Math.floor(Math.random() * 100)).padStart(2, '0');
  return `Matrícula ${cartorio}.${acervo}.${servico}.${ano}.${tipoLivro}.${livro}.${folha}.${termo}.${dv}`;
}

// Mesmo padrão já usado pro número do RG (d.RG || gerado): usa o dado real da
// NomadPay quando existe, senão sorteia — pra sempre ter algo pra mostrar tanto
// no documento gerado quanto em resumoCompleto (ver getFullBundle em src/db.js).
// CNH pode ser emitida por SSP ou DETRAN de verdade; RG no Brasil não é emitido
// por DETRAN — por isso o RG tem seu próprio fallback fixo em 'SSP', pra não
// sortear um órgão que não faz sentido pra esse tipo de documento.
function resolveOrgaoEmissorCnh(d) {
  return d.ORGAO_EMISSOR && d.ORGAO_EMISSOR !== 'SEM RESULTADO' ? d.ORGAO_EMISSOR : getRandomOrgao();
}

function resolveOrgaoEmissorRg(d) {
  return d.ORGAO_EMISSOR && d.ORGAO_EMISSOR !== 'SEM RESULTADO' ? d.ORGAO_EMISSOR : getRandomRgOrgao();
}

function resolveUfEmissao(d, fallbackUf) {
  return d.UF_EMISSAO && d.UF_EMISSAO !== 'SEM RESULTADO' ? d.UF_EMISSAO : fallbackUf;
}

// Estilo do RG em produção: texto vetorial nítido (crispText) com a tinta e a
// erosão originais e um blur leve. É a janela que a Didit aceita — testado:
// texto desenhado no rascunho de 487px (mesma textura do molde) ou blur ≥ 0.5
// ela não lê o nome; molde afiado (sharpen 2.0) ela perde a classificação RJ.
// O molde de 487px é o limite: com molde em alta (como os da CNH, 1400px)
// texto e fundo casariam naturalmente.
// Fonte original do RG (Segoe UI Bold) com tinta e erosão originais — foi a
// configuração com melhor OCR na Didit (nome lido sem erro). Tahoma regular/
// peso médio também passavam, mas trocavam uma letra do nome.
// blur 0.4 / tinta #3a3f33 / erosão 0.35: mais apagado e macio, lido sem erro
// pela Didit (nome completo). Sem erosão ela não lê o nome; blur 0.5 idem.
// Faixa em que a Didit lê o nome: texto nítido, erosão ~0.3 (0.2 e 0 falham),
// blur só por operação (qualquer blur uniforme na camada falha). Letra um
// ponto maior pra parecer mais encorpada sem engrossar o traço.
// Corpo +2 estoura a zona do nome (NAME_NOT_DETECTED); +1 é o teto.
const RG_REAL = {
  // Núcleo do "XXX" no molde é oliva quase preto (~#1a2218), não o cinza da
  // média com a borda. Sem erosão/contorno; texto no rascunho 487px junto do fundo.
  textColor: '#1a2218', erodePx: 0, boldenPx: 0, blur: 'none', layerBlur: 0,
  fontSizeDelta: 0, crispText: false, renderScale: 4,
};
// Molde que a Didit classifica (RIO_DE_JANEIRO_ID_CARD_GENERIC). MG e SP
// reprovaram em COULD_NOT_DETECT_DOCUMENT_TYPE mesmo com qualidade 100; os
// outros 23 não foram testados — DOCUMENTO_RG_VARIANTE=<UF>-real testa um deles
// em /api/verificacao sem mexer na regra de produção.
const RG_MOLDE_PRODUCAO = 'RJ';
const RG_VARIANTES_POR_UF = Object.fromEntries(
  ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI',
    'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO']
    .map((uf) => [`${uf}-real`, { molde: uf, ...RG_REAL }]),
);
export const RG_VARIANTES = RG_VARIANTES_POR_UF;

function rgVarianteAtiva() {
  const nome = process.env.DOCUMENTO_RG_VARIANTE;
  if (!nome) return null;
  const tuning = RG_VARIANTES[nome];
  if (!tuning) throw new Error(`DOCUMENTO_RG_VARIANTE desconhecida: ${nome} (use ${Object.keys(RG_VARIANTES).join(', ')})`);
  return { nome, tuning };
}

// Dados do RG estadual (molde verde). Fora do fluxo de produção desde que a Didit
// deixou de classificar esse molde — só entra via DOCUMENTO_RG_VARIANTE.
export function buildRgDocumentData(cpfInput, apiData, { molde } = {}) {
  const p = apiData?.data?.pessoa;
  const d = p?.dados || {};
  const nome = truncateNome(d.NOME || 'NOME NÃO ENCONTRADO');
  const endereco = p?.enderecos?.[0];
  const uf = endereco?.UF || 'DF';
  const anoNascimento = d.NASC && d.NASC !== 'SEM RESULTADO' ? d.NASC.split('/')[2] : null;
  // Molde forçado manda no emissor: o cartão do RJ é do DETRAN.
  // document_number = DNI; formato Didit = 6–13 dígitos (sem máscara).
  const ufEmissao = molde || resolveUfEmissao(d, uf);
  const orgaoEmissor = molde === 'RJ' ? 'DETRAN' : resolveOrgaoEmissorRg(d);
  const rgBruto = d.RG && d.RG !== 'SEM RESULTADO' ? d.RG : generateRandomRG();
  const registroGeral = formatRgDocumentoNumber(rgBruto);
  const dataExpedicao = generateRandomDate(2017, 2022);
  return {
    documentType: 'rg',
    moldeArquivo: resolveRgMoldeArquivo(molde || uf),
    formData: {
      nome,
      filiacao: resolveNomeMae(d, nome),
      dataNascimento: d.NASC && d.NASC !== 'SEM RESULTADO' ? d.NASC : '01/01/1990',
      naturalidade: endereco ? endereco.CIDADE : 'BRASÍLIA',
      orgaoEmissor,
      cpf: formatCpf(d.CPF || cpfInput),
      registroGeral,
      local: ufEmissao,
      dataExpedicao,
      registroCivil: generateRandomRegistroCivil(anoNascimento),
      assinaturaIdentificado: formatRgAssinatura(nome),
    },
    identidade: {
      gerado: 'RG',
      numero: registroGeral, orgao: orgaoEmissor, uf: ufEmissao, emissao: dataExpedicao,
      naturalidade: endereco ? endereco.CIDADE : 'BRASÍLIA',
    },
  };
}

// Monta os dados do documento a partir da resposta crua da NomadPay (mesma forma
// de `apiData` usada em /api/cpf). Decide CNH x RG: sem registro de CNH vira RG.
// Além de `formData` (usado só pra desenhar no canvas), devolve `identidade` com
// número/órgão/UF/emissão já resolvidos (dado real ou gerado) — é o que
// generateDocumentoImages() repassa pra ficar disponível em resumoCompleto.
export function buildDocumentData(cpfInput, apiData) {
  const p = apiData?.data?.pessoa;
  const d = p?.dados || {};
  const cnh = p?.cnh?.[0] || {};
  const nome = truncateNome(d.NOME || 'NOME NÃO ENCONTRADO');
  const endereco = p?.enderecos?.[0];
  const uf = endereco?.UF || 'DF';
  const local = endereco ? `${endereco.CIDADE} - ${uf}` : 'BRASÍLIA - DF';

  const variante = rgVarianteAtiva();
  if (variante) {
    return { ...buildRgDocumentData(cpfInput, apiData, { molde: variante.tuning.molde }), tuning: variante.tuning };
  }

  const temCnh = Boolean(cnh.NUMERO_CNH && cnh.NUMERO_CNH !== 'SEM RESULTADO');
  if (!temCnh) {
    return { ...buildRgDocumentData(cpfInput, apiData, { molde: RG_MOLDE_PRODUCAO }), tuning: RG_REAL };
  }

  const numeroCnh = cnh.NUMERO_CNH;
  const rg = d.RG && d.RG !== 'SEM RESULTADO' ? d.RG : generateRandomRG();
  const orgaoEmissor = resolveOrgaoEmissorCnh(d);
  const ufCnh = cnh.SIGLA_UF || uf;
  const ufEmissao = resolveUfEmissao(d, ufCnh);
  // Mesma variável usada em identidade.uf logo abaixo — garante que o "SSP/UF"
  // impresso na CNH bata com o que volta em resumoCompleto.
  const emissor = `${orgaoEmissor}/${ufEmissao}`;
  const nasc = firstValue(d, ['NASC'], '01/01/1990');
  const naturalidade = formatNaturalidade(d, endereco, ufCnh);
  const emissao = firstValue(cnh, ['DATA_EMISSAO'], generateRandomDate(2021, 2025));
  const validade = firstValue(cnh, ['DATA_VALIDADE', 'VALIDADE'], addYearsMinusOneDay(emissao, 10) || '01/01/2030');
  const habilitacao = firstValue(
    cnh,
    ['DATA_PRIMEIRA_HABILITACAO', 'PRIMEIRA_HABILITACAO', 'DATA_HABILITACAO'],
    generateRandomDate(2011, 2016),
  );
  const { categoria, catHab, letters } = parseCategorias(cnh);
  const espelho = generateRandomEspelho();
  const mae = firstValue(d, ['NOME_MAE', 'NOME_DA_MAE', 'MAE'], 'NOME DA MÃE NÃO ENCONTRADO');
  const localCnh = endereco ? `${String(endereco.CIDADE).toUpperCase()}, ${ufCnh}` : 'BRASÍLIA, DF';

  return {
    documentType: 'cnh',
    moldeArquivo: resolveMoldeArquivo(ufCnh),
    formData: {
      nome,
      docIdentidade: `${rg} ${emissor}`,
      cpf: formatCpf(d.CPF || cpfInput),
      dataNascimento: naturalidade ? `${nasc} ${naturalidade}` : nasc,
      filiacao: mae,
      registro: numeroCnh,
      validade,
      habilitacao,
      categoria: '',
      catHab,
      nacionalidade: nacionalidadeFrom(d),
      numeroEspelho: espelho,
      numeroEspelhosegundo: espelho,
      local: localCnh,
      dataEmissao: emissao,
      dataCatB: letters.includes('B') ? validade : '',
      dataCatD: letters.includes('D') ? validade : '',
      assinaturaPortador: formatAssinatura(nome),
      ...blocoEmissorCnh(ufCnh),
      codSeguranca: String(Math.floor(10000000000 + Math.random() * 90000000000)),
      numeroFormulario: `${ufCnh}${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`,
    },
    identidade: {
      gerado: 'CNH',
      numero: rg, orgao: orgaoEmissor, uf: ufEmissao, emissao,
      naturalidade: endereco ? endereco.CIDADE : 'BRASÍLIA',
    },
  };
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
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.translate(x, y);
  ctx.rotate(feel.rotate);
  ctx.scale(feel.scaleX, feel.scaleY);
  ctx.lineJoin = 'round';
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
  let line = '';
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
      ctx.lineJoin = 'round';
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
  let line = '';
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
// + object-fit: cover) numa caixa/posição/transform dados. `photo` já é uma
// Image (node-canvas) carregada — quem chama decide de onde veio (buffer/arquivo).
function drawPhoto(ctx, photo, box, imgPos) {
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

async function renderDocumentoCanvas(formData, moldeArquivo, photo) {
  const { textPositions, imagePosition } = await loadCnhLayout(moldeArquivo);
  const canvas = createCanvas(CANVAS_W * RENDER_SCALE, CANVAS_H * RENDER_SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(RENDER_SCALE, RENDER_SCALE);

  const bg = await loadImage(getMoldePath(moldeArquivo));
  ctx.drawImage(bg, 0, 0, CANVAS_W, CANVAS_H);

  if (photo) drawPhoto(ctx, photo, PHOTO_BOX, imagePosition);

  Object.keys(textPositions).forEach((field) => {
    const pos = textPositions[field];
    const value = String(formData[field] ?? '');
    if (!pos || !value) return;

    const isVertical = field === 'numeroEspelho' || field === 'numeroEspelhosegundo';
    const isRed = CNH_RED_FIELDS.has(field);
    const isSignature = CNH_SIGNATURE_FIELDS.has(field);
    const isWrapping = CNH_WRAP_FIELDS.has(field);

    const isEmissorRubrica = field === 'assinaturaEmissor';
    const isCenter = CNH_CENTER_FIELDS.has(field);

    const fontSize = isSignature ? CNH_SIGNATURE_FONT : (CNH_FIELD_FONT_SIZES[field] || 14);
    const fontWeight = CNH_BOLD_FIELDS.has(field) ? 700 : 400;
    const fontStyle = 'normal';
    const fontFamily = isSignature
      ? FONT_STACKS.assinatura
      : isVertical
        ? FONT_STACKS.espelho
        : FONT_STACKS.texto;
    const strokeWidth = 0;

    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.filter = CNH_INK_BLUR;
    ctx.fillStyle = isVertical ? ESPELHO_INK : isRed ? CNH_RED_INK : CNH_INK_COLOR;
    ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
    ctx.textAlign = isCenter ? 'center' : 'left';

    if (isVertical) {
      const columnHeight = measureEspelhoText(ctx, value);
      ctx.save();
      ctx.textBaseline = 'top';
      ctx.translate(pos.x, pos.y + columnHeight);
      ctx.rotate(-Math.PI / 2);
      fillEspelhoText(ctx, value, 0, 0);
      ctx.restore();
    } else if (isEmissorRubrica) {
      drawEmissorRubrica(ctx, value, pos.x, pos.y, SIGNATURE_INK);
    } else if (isWrapping) {
      ctx.textBaseline = 'top';
      const maxWidthPx = field === 'nomeEmissor' ? 210 : 300;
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
      ctx.textBaseline = 'top';
      ctx.fillText(value, pos.x, pos.y);
    } else {
      ctx.textBaseline = 'top';
      fillCnhText(ctx, value, pos.x, pos.y, strokeWidth);
    }
    ctx.restore();
  });

  return canvas;
}

// Cor dos campos impressos/datilografados do RG (tudo exceto a assinatura).
// Preto puro (#000000) fica denso/artificial demais perto do resto do molde —
// medindo o "XXXXXXXXXXXXX" de referência (campo DNI) a tinta impressa lá é um
// cinza-oliva envelhecido (~rgb(70,78,56)), não preto sólido. Opaco (alpha 1)
// de propósito — ver RG_TEXT_ERODE_PX logo abaixo pra como o peso visual é
// ajustado sem "desbotar" a tinta.
const RG_TEXT_COLOR = '#2a2f22';

// O node-canvas (Cairo) rasteriza a MESMA fonte/peso/tamanho com bem mais
// cobertura de tinta que o Canvas de navegador que gerou a referência
// (GERADORCNH) — medido: ~40% mais pixels escuros pro mesmo texto, mesma
// posição, mesmo font-size. Não é bug de família/peso de fonte (já
// conferido via ctx.measureText — carrega igual, largura idêntica); é
// diferença de engine de rasterização/antialiasing entre Cairo e o
// navegador. Reduzir a opacidade do preenchimento "resolvia" a densidade
// mas deixava a tinta com aspecto desbotado/acinzentado (perde o "escuro"
// da referência). Por isso, em vez de opacidade, corta-se uma borda bem
// fina de cada letra depois de preencher sólida (globalCompositeOperation
// "destination-out" + strokeText) — afina o traço mantendo o núcleo 100%
// opaco. Valor calibrado medindo densidade de pixels escuros do "BRUNO
// MANOEL DE LIMA TEIXEIRA" gerado aqui contra o mesmo texto na referência
// (GERADORCNH/frente.jpg) até baterem.
const RG_TEXT_ERODE_PX = 0.2;

// Blur bem sutil (bem menor que o inicialmente tentado, 0.4px, que causava
// "fantasma" no Cairo) — só pra tirar a serrilha/aspereza da erosão, sem
// reintroduzir o traço duplicado.
const RG_TEXT_BLUR = 'blur(0.15px)';

// Cor da assinatura (mesma de GERADORCNH/src/cnhgenerator.jsx) — preto
// levemente translúcido em vez de #000 sólido, pra combinar com o blend
// multiply aplicado no texto (ver renderRgDocumentoCanvas).
const INK_COLOR = 'rgba(20, 20, 20, 0.92)';

// Molde do RG é uma imagem de baixa resolução nativa (487x672, ver
// getRgMoldePath) — diferente do molde de CNH, que já vem em alta resolução
// (1400x1960 = CANVAS * RENDER_SCALE, 1 px do molde por 1 px de canvas, sem
// reamostragem). Se o texto fosse desenhado direto num canvas 2x (como
// antes, com halo/blur manual só na camada de texto pra disfarçar), o fundo
// saía borrado pela ampliação do canvas e o núcleo do texto saía nítido —
// de perto fica visivelmente "mais limpo" que o resto do documento (ex.:
// comparado com o "XXXXXXXXXXXXXXX" impresso no próprio molde). Por isso
// desenhamos tudo — fundo, foto e texto — num rascunho na resolução nativa
// do molde e só depois ampliamos o composto inteiro de uma vez: texto e
// fundo passam pela mesma reamostragem e ficam com a mesma "textura" de
// pixel, sem precisar de blur manual (mesmo ajuste feito no client, ver
// public/cnh-generator.js).
export async function renderRgDocumentoCanvas(formData, moldeArquivo, photo, tuning = {}) {
  const textColor = tuning.textColor ?? RG_TEXT_COLOR;
  const textBlur = tuning.blur ?? RG_TEXT_BLUR;
  const erodePx = tuning.erodePx ?? RG_TEXT_ERODE_PX;
  const boldenPx = tuning.boldenPx ?? 0;
  const renderScale = tuning.renderScale ?? RG_RENDER_SCALE;
  // Layout calibrado pro molde REALMENTE usado (moldeArquivo já veio resolvido
  // por resolveRgMoldeArquivo — pode ser um UF sorteado, não o real da pessoa),
  // com fallback pro de MG se por algum motivo vier um UF fora do mapa.
  const { textPositions: RG_TEXT_POSITIONS, imagePosition: RG_IMAGE_POSITION } =
    RG_LAYOUT_BY_UF[moldeArquivo] || RG_LAYOUT_BY_UF.MG;

  const draft = createCanvas(RG_CANVAS_W, RG_CANVAS_H);
  const draftCtx = draft.getContext('2d');

  const bg = await loadImage(getRgMoldePath(moldeArquivo));
  draftCtx.drawImage(bg, 0, 0, RG_CANVAS_W, RG_CANVAS_H);

  if (photo) drawPhoto(draftCtx, photo, RG_PHOTO_BOX, RG_IMAGE_POSITION);

  const drawText = (ctx, blurFor = textBlur) => Object.keys(RG_TEXT_POSITIONS).forEach((field) => {
    const pos = RG_TEXT_POSITIONS[field];
    const value = String(formData[field] ?? '');
    if (!pos || !value) return;

    const isSignature = field === 'assinaturaIdentificado';
    const isWrapping = field === 'filiacao' || field === 'nome';

    const fontSize = (RG_FIELD_FONT_SIZES[field] ?? (RG_COMPACT_FIELDS.has(field) ? 9 : 11))
      + (isSignature ? 0 : (tuning.fontSizeDelta ?? 0));
    const fontWeight = isSignature ? 400 : (tuning.fontWeight ?? 700);
    const fontFamily = isSignature ? FONT_STACKS.rgAssinatura : (tuning.fontFamily ?? FONT_STACKS.rgTexto);

    // globalCompositeOperation "multiply" e ctx.filter blur "normal" (0.4px)
    // foram testados e descartados: no node-canvas (Cairo), qualquer um dos
    // dois sozinho já produz um "fantasma"/traço duplicado nas letras depois
    // da ampliação 2x do rascunho (comportamento diferente do Canvas de
    // navegador). RG_TEXT_BLUR é bem mais fraco (0.15px) e só entra no
    // preenchimento — não na erosão abaixo, pra não amplificar o fantasma.
    ctx.fillStyle = isSignature ? INK_COLOR : textColor;
    ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    ctx.textAlign = 'left';

    // Depois de preencher sólido, "corrói" uma borda fininha de cada letra
    // (destination-out apaga com base no alfa do traço, não na cor) — afina
    // o peso visual sem perder opacidade no núcleo. Só nos campos impressos
    // (não na assinatura, que já é fonte cursiva fina).
    const erode = (drawFn) => {
      if (!isSignature) ctx.filter = blurFor;
      drawFn();
      ctx.filter = 'none';
      if (!isSignature && erodePx > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'black';
        // Proporcional ao corpo: valor fixo afinava demais os campos menores
        // do verso (registro, local, matrícula) em relação ao nome.
        ctx.lineWidth = erodePx * (fontSize / 11);
        drawFn(true);
        ctx.restore();
      }
      // boldenPx DEPOIS da erosão: contorno na própria cor preenche o sulco
      // que a erosão abre no contorno — engrossa sem deixar a letra "vazada"
      // (contorno antes da erosão deixava borda escura com miolo claro).
      if (!isSignature && boldenPx > 0) {
        ctx.save();
        ctx.strokeStyle = textColor;
        ctx.lineWidth = boldenPx;
        ctx.lineJoin = 'round';
        drawFn(true);
        ctx.restore();
      }
    };

    if (isWrapping) {
      ctx.textBaseline = 'top';
      const maxWidthPx = RG_WRAP_MAX_PX[field] ?? 250;
      const lineHeight = fontSize * 1.2;
      wrapText(ctx, value, maxWidthPx).forEach((line, i) => {
        const y = pos.y + i * lineHeight;
        erode((stroke) => (stroke ? ctx.strokeText(line, pos.x, y) : ctx.fillText(line, pos.x, y)));
      });
    } else if (isSignature) {
      const signed = formatRgAssinatura(value);
      const leading = fontSize * 0.12;
      const ascent = fontSize * 1.3;
      const maxSize = 22;
      const maxWidth = 180;
      const fitted = fitSignatureSize(ctx, signed, fontFamily, maxWidth, 400, maxSize);
      ctx.font = `normal 400 ${fitted}px ${fontFamily}`;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(signed, pos.x, pos.y + ascent + leading);
    } else {
      ctx.textBaseline = 'top';
      erode((stroke) => (stroke ? ctx.strokeText(value, pos.x, pos.y) : ctx.fillText(value, pos.x, pos.y)));
    }
  });

  // Padrão: texto no rascunho, ampliado junto com o fundo (mesma textura).
  // crispText: texto no canvas final já ampliado, via ctx.scale — mesmas
  // coordenadas, mas renderização vetorial nítida (pro OCR da Didit).
  const canvas = createCanvas(RG_CANVAS_W * renderScale, RG_CANVAS_H * renderScale);
  const finalCtx = canvas.getContext('2d');
  if (!tuning.crispText) {
    drawText(draftCtx);
    finalCtx.drawImage(draft, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  // Texto nítido (preenchimento + erosão secos) numa camada própria, borrada
  // inteira ao compor: blur aplicado por operação de desenho vaza escuro pra
  // fora da letra e a erosão abre um anel claro no contorno (letra "vazada").
  const drawTextLayer = (ctx) => {
    const layer = createCanvas(canvas.width, canvas.height);
    const layerCtx = layer.getContext('2d');
    layerCtx.scale(renderScale, renderScale);
    drawText(layerCtx, textBlur);
    // layerBlur em px do canvas final: 0.4/0.8/1.6 derrubam a leitura do nome na Didit.
    const layerBlur = tuning.layerBlur ?? 0;
    ctx.save();
    if (layerBlur > 0) ctx.filter = `blur(${layerBlur}px)`;
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
  };

  // moldeSharpen: em vez de borrar o texto pra casar com o molde de 487px,
  // amplia o molde com Lanczos + unsharp pra ele se aproximar do texto —
  // o documento inteiro vira "um scan nítido só" e a Didit lê melhor.
  if (tuning.moldeSharpen) {
    const moldeNitido = await sharp(getRgMoldePath(moldeArquivo))
      .resize(canvas.width, canvas.height, { kernel: 'lanczos3', fit: 'fill' })
      .sharpen({ sigma: tuning.moldeSharpen })
      .png()
      .toBuffer();
    finalCtx.drawImage(await loadImage(moldeNitido), 0, 0);
    finalCtx.save();
    finalCtx.scale(renderScale, renderScale);
    if (photo) drawPhoto(finalCtx, photo, RG_PHOTO_BOX, RG_IMAGE_POSITION);
    finalCtx.restore();
    drawTextLayer(finalCtx);
    return canvas;
  }

  finalCtx.drawImage(draft, 0, 0, canvas.width, canvas.height);
  drawTextLayer(finalCtx);
  return canvas;
}

export function cropCanvasHalf(sourceCanvas, half, splitRatio = 0.5) {
  const splitY = Math.round(sourceCanvas.height * splitRatio);
  const topHeight = splitY;
  const bottomHeight = sourceCanvas.height - splitY;
  const height = half === 'bottom' ? bottomHeight : topHeight;

  const halfCanvas = createCanvas(sourceCanvas.width, height);
  const ctx = halfCanvas.getContext('2d');
  const sy = half === 'bottom' ? splitY : 0;
  ctx.drawImage(sourceCanvas, 0, sy, sourceCanvas.width, height, 0, 0, sourceCanvas.width, height);
  return halfCanvas;
}

// Gera o documento (CNH ou RG, decidido pelos dados do CPF) a partir da foto
// enviada (Buffer), corta na proporção certa pra cada tipo e retorna
// { frenteBuffer, versoBuffer, formData, documentType, identidade } prontos pra Didit.
export async function generateDocumentoImages(cpfInput, apiData, photoBuffer) {
  const { documentType, moldeArquivo, formData, identidade, tuning } = buildDocumentData(cpfInput, apiData);

  const photo = photoBuffer ? await loadImage(photoBuffer) : null;

  if (documentType === 'rg') {
    const full = await renderRgDocumentoCanvas(formData, moldeArquivo, photo, tuning);
    let frente = cropCanvasHalf(full, 'top', RG_SPLIT_RATIO);
    let verso = cropCanvasHalf(full, 'bottom', RG_SPLIT_RATIO);
    if (tuning?.swap) [frente, verso] = [verso, frente];
    return {
      frenteBuffer: frente.toBuffer('image/png'),
      versoBuffer: verso.toBuffer('image/png'),
      formData, documentType, identidade,
    };
  }

  const fullCanvas = await renderDocumentoCanvas(formData, moldeArquivo, photo);
  const frenteCanvas = cropCanvasHalf(fullCanvas, 'top', SPLIT_RATIO);
  const versoCanvas = cropCanvasHalf(fullCanvas, 'bottom', SPLIT_RATIO);

  const frenteBuffer = frenteCanvas.toBuffer('image/png');
  const versoBuffer = versoCanvas.toBuffer('image/png');

  return { frenteBuffer, versoBuffer, formData, documentType, identidade };
}
