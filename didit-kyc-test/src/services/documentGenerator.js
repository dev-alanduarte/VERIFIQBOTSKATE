// Geração automática do documento (CNH ou RG) a partir do CPF + foto — porta
// server-side (node-canvas) de `public/cnh-generator.js`, que por sua vez é porta
// fiel de GERADORCNH/src/cnhgenerator.jsx. Mesmas posições/moldes/fontes/proporção
// de corte já calibradas visualmente lá. Ajustar algo em qualquer um dos três
// exige repetir nos outros dois — não tem import cruzado de propósito (o do
// navegador roda em <canvas> do DOM, este roda em node-canvas, sem DOM).
import { createCanvas, loadImage, registerFont } from 'canvas';
import path from 'node:path';

const PUBLIC_DIR = path.join(process.cwd(), 'public');

// ===================== Fontes =====================
// Uma chamada registerFont() por combinação (arquivo, weight, style) — precisa
// bater com o que `ctx.font` pede mais abaixo. Ao contrário do navegador (que
// carrega @font-face sob demanda), aqui é registro único no boot do processo.
registerFont(path.join(PUBLIC_DIR, 'fonts/fontescnh/courier-new-os-bold.ttf'), {
  family: 'Courier New OS', weight: '700',
});
registerFont(path.join(PUBLIC_DIR, 'fonts/fontescnh/arial-mt-pro.otf'), {
  family: 'Arial MT Pro', weight: '400',
});
registerFont(path.join(PUBLIC_DIR, 'fonts/fontescnh/bimbo-trial.ttf'), {
  family: 'Bimbo Trial', weight: '400',
});
registerFont(path.join(PUBLIC_DIR, 'fonts/fontesrg/Segoe UI Bold.ttf'), {
  family: 'Segoe UI RG', weight: '700',
});

// ===================== CNH =====================
const CANVAS_W = 700;
const CANVAS_H = 980;
const RENDER_SCALE = 2;

// O molde de CNH tem uma margem em branco entre "1ª HABILITAÇÃO" e
// "OBSERVAÇÕES" cujo meio cai perto de 51,94% da altura total (não 50%).
const SPLIT_RATIO = 0.5194;

// Todos os moldes em public/cnhmoldes/ foram normalizados pra "<UF>.jpg" na
// mesma resolução (1400x1960px) — mesmas coordenadas valem pra todos. SP fica
// de fora do pool de propósito (o molde não ficou bom o suficiente).
const MOLDES_LIST = [
  'AC', 'AL', 'AP', 'BA', 'CE', 'DF', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB',
  'PE', 'PI', 'PR', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE',
];
const MOLDES_DISPONIVEIS = new Set(MOLDES_LIST);

function resolveMoldeArquivo(uf) {
  const sigla = String(uf || '').toUpperCase();
  if (MOLDES_DISPONIVEIS.has(sigla)) return sigla;
  return MOLDES_LIST[Math.floor(Math.random() * MOLDES_LIST.length)];
}

const getMoldePath = (arquivo) => path.join(PUBLIC_DIR, 'cnhmoldes', `${arquivo}.jpg`);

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
const RG_CANVAS_W = 487;
const RG_CANVAS_H = 672;
const RG_SPLIT_RATIO = 0.494;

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
  texto: '"Courier New OS"',
  espelho: '"Arial MT Pro"',
  assinatura: '"Bimbo Trial"',
  rgTexto: '"Segoe UI RG"',
};

const ORGAOS_EMISSORES = ['SSP', 'DETRAN'];
// Só pro RG (a CNH usa ORGAOS_EMISSORES acima) — sorteado quando a NomadPay não
// tem ORGAO_EMISSOR real pra esse CPF.
const RG_ORGAOS_EMISSORES = ['SSP', 'SDS', 'SESP', 'SEJUSP', 'PC'];

const MAX_NOME_LENGTH = 33;
const truncateNome = (nome) => {
  const value = String(nome || '').trim();
  if (value.length <= MAX_NOME_LENGTH) return value;
  const sliced = value.slice(0, MAX_NOME_LENGTH);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 0 ? sliced.slice(0, lastSpace) : sliced).trimEnd();
};

function generateRandomRG() {
  const num = Math.floor(Math.random() * 10000000).toString().padStart(7, '0');
  const digito = Math.floor(Math.random() * 9);
  return `${num}${digito}`;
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

  const temCnh = Boolean(cnh.NUMERO_CNH && cnh.NUMERO_CNH !== 'SEM RESULTADO');

  if (!temCnh) {
    const anoNascimento = d.NASC && d.NASC !== 'SEM RESULTADO' ? d.NASC.split('/')[2] : null;
    const registroGeral = d.RG && d.RG !== 'SEM RESULTADO' ? d.RG : generateRandomRG();
    const orgaoEmissor = resolveOrgaoEmissorRg(d);
    const ufEmissao = resolveUfEmissao(d, uf);
    const dataExpedicao = generateRandomDate(2017, 2022);
    return {
      documentType: 'rg',
      moldeArquivo: resolveRgMoldeArquivo(uf),
      formData: {
        nome,
        filiacao: d.NOME_MAE || 'NOME DA MÃE NÃO ENCONTRADO',
        dataNascimento: d.NASC && d.NASC !== 'SEM RESULTADO' ? d.NASC : '01/01/1990',
        naturalidade: endereco ? endereco.CIDADE : 'BRASÍLIA',
        orgaoEmissor,
        cpf: formatCpf(d.CPF || cpfInput),
        registroGeral,
        // Mesma variável usada em identidade.uf logo abaixo — garante que o "UF"
        // impresso no RG seja sempre idêntico ao que volta em resumoCompleto.
        local: ufEmissao,
        dataExpedicao,
        registroCivil: generateRandomRegistroCivil(anoNascimento),
        assinaturaIdentificado: nome,
      },
      identidade: {
        numero: registroGeral, orgao: orgaoEmissor, uf: ufEmissao, emissao: dataExpedicao,
        naturalidade: endereco ? endereco.CIDADE : 'BRASÍLIA',
      },
    };
  }

  const rg = d.RG && d.RG !== 'SEM RESULTADO' ? d.RG : generateRandomRG();
  const orgaoEmissor = resolveOrgaoEmissorCnh(d);
  const ufCnh = cnh.SIGLA_UF || uf;
  const ufEmissao = resolveUfEmissao(d, ufCnh);
  // Mesma variável usada em identidade.uf logo abaixo — garante que o "SSP/UF"
  // impresso na CNH bata com o que volta em resumoCompleto.
  const emissor = `${orgaoEmissor}/${ufEmissao}`;
  const emissao =
    cnh.DATA_EMISSAO && cnh.DATA_EMISSAO !== 'SEM RESULTADO' ? cnh.DATA_EMISSAO : generateRandomDate(2021, 2025);
  const habilitacao = generateRandomDate(2011, 2016);
  const espelho = generateRandomEspelho();

  return {
    documentType: 'cnh',
    moldeArquivo: resolveMoldeArquivo(ufCnh),
    formData: {
      nome,
      docIdentidade: rg,
      orgaoEmissor: emissor,
      cpf: formatCpf(d.CPF || cpfInput),
      dataNascimento: d.NASC || '01/01/1990',
      filiacao: d.NOME_MAE || 'NOME DA MÃE NÃO ENCONTRADO',
      registro: cnh.NUMERO_CNH || '0000000000',
      validade: '01/01/2030',
      habilitacao,
      numeroEspelho: espelho,
      numeroEspelhosegundo: espelho,
      local,
      dataEmissao: emissao,
      assinaturaEmissor: nome,
    },
    identidade: {
      numero: rg, orgao: orgaoEmissor, uf: ufEmissao, emissao,
      naturalidade: endereco ? endereco.CIDADE : 'BRASÍLIA',
    },
  };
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
  const canvas = createCanvas(CANVAS_W * RENDER_SCALE, CANVAS_H * RENDER_SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(RENDER_SCALE, RENDER_SCALE);

  const bg = await loadImage(getMoldePath(moldeArquivo));
  ctx.drawImage(bg, 0, 0, CANVAS_W, CANVAS_H);

  if (photo) drawPhoto(ctx, photo, PHOTO_BOX, IMAGE_POSITION);

  Object.keys(TEXT_POSITIONS).forEach((field) => {
    const pos = TEXT_POSITIONS[field];
    const value = String(formData[field] ?? '');
    if (!pos || !value) return;

    const isVertical = field === 'numeroEspelho' || field === 'numeroEspelhosegundo';
    const isRed = field === 'registro' || field === 'validade';
    const isSignature = field === 'assinaturaEmissor';
    const isWrapping = field === 'filiacao';

    const fontSize = isVertical ? 26 : 19;
    const fontWeight = isVertical || isSignature ? 400 : 700;
    const fontStyle = isVertical ? 'italic' : 'normal';
    const fontFamily = isVertical ? FONT_STACKS.espelho : isSignature ? FONT_STACKS.assinatura : FONT_STACKS.texto;

    ctx.fillStyle = isRed ? '#dc2626' : '#000000';
    ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
    ctx.textAlign = 'left';

    if (isVertical) {
      const columnHeight = ctx.measureText(value).width;
      ctx.save();
      ctx.textBaseline = 'top';
      ctx.translate(pos.x, pos.y + columnHeight);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(value, 0, 0);
      ctx.restore();
    } else if (isWrapping) {
      ctx.textBaseline = 'top';
      const maxWidthPx = ctx.measureText('0').width * 20;
      const lineHeight = fontSize * 1.25;
      wrapText(ctx, value, maxWidthPx).forEach((line, i) => {
        ctx.fillText(line, pos.x, pos.y + i * lineHeight);
      });
    } else if (isSignature) {
      const metrics = ctx.measureText(value);
      const ascent = metrics.actualBoundingBoxAscent || fontSize * 0.7;
      const leading = fontSize * 0.12;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(value, pos.x, pos.y + ascent + leading);
    } else {
      ctx.textBaseline = 'top';
      ctx.fillText(value, pos.x, pos.y);
    }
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
async function renderRgDocumentoCanvas(formData, moldeArquivo, photo) {
  // Layout calibrado pro molde REALMENTE usado (moldeArquivo já veio resolvido
  // por resolveRgMoldeArquivo — pode ser um UF sorteado, não o real da pessoa),
  // com fallback pro de MG se por algum motivo vier um UF fora do mapa.
  const { textPositions: RG_TEXT_POSITIONS, imagePosition: RG_IMAGE_POSITION } =
    RG_LAYOUT_BY_UF[moldeArquivo] || RG_LAYOUT_BY_UF.MG;

  const draft = createCanvas(RG_CANVAS_W, RG_CANVAS_H);
  const ctx = draft.getContext('2d');

  const bg = await loadImage(getRgMoldePath(moldeArquivo));
  ctx.drawImage(bg, 0, 0, RG_CANVAS_W, RG_CANVAS_H);

  if (photo) drawPhoto(ctx, photo, RG_PHOTO_BOX, RG_IMAGE_POSITION);

  Object.keys(RG_TEXT_POSITIONS).forEach((field) => {
    const pos = RG_TEXT_POSITIONS[field];
    const value = String(formData[field] ?? '');
    if (!pos || !value) return;

    const isSignature = field === 'assinaturaIdentificado';
    const isWrapping = field === 'filiacao' || field === 'nome';

    const fontSize = RG_FIELD_FONT_SIZES[field] ?? (RG_COMPACT_FIELDS.has(field) ? 8 : 11);
    const fontWeight = isSignature ? 400 : 700;
    const fontFamily = isSignature ? FONT_STACKS.assinatura : FONT_STACKS.rgTexto;

    // globalCompositeOperation "multiply" e ctx.filter blur "normal" (0.4px)
    // foram testados e descartados: no node-canvas (Cairo), qualquer um dos
    // dois sozinho já produz um "fantasma"/traço duplicado nas letras depois
    // da ampliação 2x do rascunho (comportamento diferente do Canvas de
    // navegador). RG_TEXT_BLUR é bem mais fraco (0.15px) e só entra no
    // preenchimento — não na erosão abaixo, pra não amplificar o fantasma.
    ctx.fillStyle = isSignature ? INK_COLOR : RG_TEXT_COLOR;
    ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    ctx.textAlign = 'left';

    // Depois de preencher sólido, "corrói" uma borda fininha de cada letra
    // (destination-out apaga com base no alfa do traço, não na cor) — afina
    // o peso visual sem perder opacidade no núcleo. Só nos campos impressos
    // (não na assinatura, que já é fonte cursiva fina).
    const erode = (drawFn) => {
      if (!isSignature) ctx.filter = RG_TEXT_BLUR;
      drawFn();
      ctx.filter = 'none';
      if (!isSignature && RG_TEXT_ERODE_PX > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'black';
        ctx.lineWidth = RG_TEXT_ERODE_PX;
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
      // No node-canvas (Cairo), TextMetrics.actualBoundingBoxAscent NÃO mede o
      // contorno real da tinta (como no navegador) — devolve sempre ≈fontSize,
      // sem relação com o quanto a fonte cursiva "Bimbo Trial" realmente sobe
      // acima da baseline. Usar esse valor (como GERADORCNH faz, calibrado só
      // pro navegador) deixa a assinatura fora de posição aqui. Substituído por
      // um multiplicador calibrado visualmente contra a referência do
      // navegador (GERADORCNH, "salvar documento").
      const leading = fontSize * 0.12;
      const ascent = fontSize * 1.3;
      ctx.font = `${fontWeight} ${fontSize + 5}px ${fontFamily}`;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(value, pos.x, pos.y + ascent + leading);
    } else {
      ctx.textBaseline = 'top';
      erode((stroke) => (stroke ? ctx.strokeText(value, pos.x, pos.y) : ctx.fillText(value, pos.x, pos.y)));
    }
  });

  // Amplia o rascunho inteiro (fundo + foto + texto) de uma vez só, igual o
  // molde sozinho era ampliado antes — mesma reamostragem pra tudo.
  const canvas = createCanvas(RG_CANVAS_W * RENDER_SCALE, RG_CANVAS_H * RENDER_SCALE);
  canvas.getContext('2d').drawImage(draft, 0, 0, canvas.width, canvas.height);

  return canvas;
}

function cropCanvasHalf(sourceCanvas, half, splitRatio = 0.5) {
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
  const { documentType, moldeArquivo, formData, identidade } = buildDocumentData(cpfInput, apiData);

  const photo = photoBuffer ? await loadImage(photoBuffer) : null;

  const isRg = documentType === 'rg';
  const fullCanvas = isRg
    ? await renderRgDocumentoCanvas(formData, moldeArquivo, photo)
    : await renderDocumentoCanvas(formData, moldeArquivo, photo);
  const splitRatio = isRg ? RG_SPLIT_RATIO : SPLIT_RATIO;

  const frenteCanvas = cropCanvasHalf(fullCanvas, 'top', splitRatio);
  const versoCanvas = cropCanvasHalf(fullCanvas, 'bottom', splitRatio);

  const frenteBuffer = frenteCanvas.toBuffer('image/png');
  const versoBuffer = versoCanvas.toBuffer('image/png');

  return { frenteBuffer, versoBuffer, formData, documentType, identidade };
}
