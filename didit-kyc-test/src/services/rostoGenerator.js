import OpenAI from 'openai';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const PASTA_ROSTOS = path.join(process.cwd(), 'rostos');

export class RostoValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RostoValidationError';
    this.status = 400;
  }
}

const apiKey = process.env.OPENAI_API_KEY || process.env.API_KEY_OPENAI;
const openai = apiKey ? new OpenAI({ apiKey }) : null;

// Reaproveitar rostos já gerados (pool em disco) em vez de chamar a OpenAI a cada
// documento. USAR_GERADOS=true (padrão) sorteia um rosto pronto de ./rostos —
// geração vira milissegundos, sem rate limit (250 IPM) nem custo. =false gera
// um rosto novo na OpenAI como antes.
export const USAR_GERADOS =
  String(process.env.USAR_GERADOS ?? 'true').trim().toLowerCase() !== 'false';

// Índice do pool em memória (a pasta tem dezenas de milhares de arquivos; não dá
// pra fazer readdir a cada request). Recarrega sob demanda a cada POOL_TTL_MS.
const POOL_TTL_MS = Number(process.env.POOL_TTL_MS || 60_000);
let _pool = null;
let _poolEm = 0;

export function invalidarPoolCache() {
  _pool = null;
}

// Rostos novos são salvos com prefixo "m-"/"f-"/"x-" pra dar pra filtrar por sexo.
// Os ~19 mil antigos têm nome UUID puro (sem rótulo) — entram como "semRotulo" e
// servem de fallback. UUID nunca começa com "m-"/"f-"/"x-" (dash só na 9ª posição),
// então não há colisão de prefixo.
function carregarPool() {
  const agora = Date.now();
  if (_pool && agora - _poolEm < POOL_TTL_MS) return _pool;
  let arquivos = [];
  try {
    arquivos = fsSync.readdirSync(PASTA_ROSTOS).filter((f) => f.toLowerCase().endsWith('.jpg'));
  } catch {
    arquivos = [];
  }
  const pool = { homem: [], mulher: [], semRotulo: [], todos: arquivos };
  for (const f of arquivos) {
    if (f.startsWith('m-')) pool.homem.push(f);
    else if (f.startsWith('f-')) pool.mulher.push(f);
    else pool.semRotulo.push(f); // "x-" e UUIDs antigos
  }
  _pool = pool;
  _poolEm = agora;
  return pool;
}

// Sorteia um rosto do pool combinando com o sexo quando houver rótulo; senão,
// qualquer um. Devolve null se o pool estiver vazio (aí o chamador gera na OpenAI).
async function escolherDoPool(sexoNorm) {
  const pool = carregarPool();
  if (pool.todos.length === 0) return null;

  let candidatos;
  if (sexoNorm === 'homem') candidatos = pool.homem.length ? pool.homem : pool.todos;
  else if (sexoNorm === 'mulher') candidatos = pool.mulher.length ? pool.mulher : pool.todos;
  else candidatos = pool.todos;

  const arquivo = candidatos[crypto.randomInt(candidatos.length)];
  const buffer = await fs.readFile(path.join(PASTA_ROSTOS, arquivo));
  return { arquivo, buffer, caracteristicas: null, url: `/rostos/${arquivo}`, doPool: true };
}

const generos = ['homem', 'mulher'];
const cabelos = [
  'preto liso',
  'preto cacheado',
  'preto crespo',
  'castanho liso',
  'castanho ondulado',
  'castanho cacheado',
  'loiro curto',
  'loiro ondulado',
  'ruivo',
  'grisalho',
];
const tonsDePele = ['clara', 'morena clara', 'morena', 'oliva', 'escura'];
const rostos = ['oval', 'redondo', 'quadrado', 'alongado', 'em formato de coração'];
const roupas = [
  'camiseta lisa',
  'camisa social',
  'camisa polo',
  'blusa de gola alta',
  'suéter simples',
];
const detalhes = [
  'sem acessórios',
  'sem acessórios',
  'com sardas leves',
  'com sobrancelhas grossas',
];

function aleatorio(lista) {
  return lista[crypto.randomInt(lista.length)];
}

export function normalizarSexo(valor) {
  if (valor == null || valor === '') return undefined;
  const v = String(valor).trim().toLowerCase();
  if (['f', 'feminino', 'mulher'].includes(v)) return 'mulher';
  if (['m', 'masculino', 'homem'].includes(v)) return 'homem';
  if (['i', 'indefinido'].includes(v)) return undefined;
  throw new RostoValidationError(`Sexo inválido: "${valor}" (use F, M ou I)`);
}

export function idadeDeNascimento(valor) {
  if (valor == null || valor === '') return undefined;
  const texto = String(valor).trim();
  let dia, mes, ano;
  let m = texto.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) [, dia, mes, ano] = m;
  else if ((m = texto.match(/^(\d{4})-(\d{2})-(\d{2})$/))) [, ano, mes, dia] = m;
  else throw new RostoValidationError(`Data de nascimento inválida: "${valor}" (use DD/MM/AAAA)`);

  const nasc = new Date(Number(ano), Number(mes) - 1, Number(dia));
  if (
    Number.isNaN(nasc.getTime())
    || nasc.getDate() !== Number(dia)
    || nasc.getMonth() !== Number(mes) - 1
    || nasc.getFullYear() !== Number(ano)
  ) {
    throw new RostoValidationError(`Data de nascimento inválida: "${valor}"`);
  }

  const hoje = new Date();
  let idade = hoje.getFullYear() - nasc.getFullYear();
  const aniversarioPassou =
    hoje.getMonth() > nasc.getMonth()
    || (hoje.getMonth() === nasc.getMonth() && hoje.getDate() >= nasc.getDate());
  if (!aniversarioPassou) idade--;

  if (idade < 0 || idade > 110) {
    throw new RostoValidationError(`Data de nascimento fora do intervalo: "${valor}"`);
  }
  return idade;
}

export function sortearCaracteristicas(opcoes = {}) {
  const genero = generos.includes(opcoes.genero) ? opcoes.genero : aleatorio(generos);
  const idade = Number.isInteger(opcoes.idade) ? opcoes.idade : crypto.randomInt(20, 66);

  let cabelo = aleatorio(cabelos);
  if (idade < 45 && cabelo === 'grisalho') {
    cabelo = aleatorio(cabelos.filter((c) => c !== 'grisalho'));
  }
  if (idade >= 65 && crypto.randomInt(100) < 60) {
    cabelo = aleatorio(['grisalho', 'branco']);
  }

  const caracteristicas = {
    genero,
    idade,
    cabelo,
    pele: aleatorio(tonsDePele),
    rosto: aleatorio(rostos),
    roupa: aleatorio(roupas),
    detalhe: aleatorio(detalhes),
  };
  if (genero === 'homem') {
    caracteristicas.barba = aleatorio(['sem barba', 'sem barba', 'barba curta', 'barba cheia', 'bigode']);
  }
  return caracteristicas;
}

function montarPrompt(c) {
  return `
Foto 3x4 de documento oficial, tirada em cabine fotográfica com câmera digital real
(passaporte/CNH), de uma pessoa adulta brasileira fictícia.

NÃO é ilustração, NÃO é pintura, NÃO é CGI, NÃO é 3D, NÃO é cartoon,
NÃO é filtro de beleza nem pele airbrush.

Características:
- ${c.genero}
- ${c.idade} anos (aparência condizente com essa idade: poros, rugas leves se couber, volume do rosto)
- cabelo ${c.cabelo}, fios visíveis e naturais
- pele ${c.pele}, com poros, textura, pequenas manchas ou brilho oleoso irregular
- rosto ${c.rosto}, assimetria facial leve e natural
- ${c.detalhe}${c.barba ? `\n- ${c.barba}, pelos com densidade irregular` : ''}
- vestindo ${c.roupa} simples, tecido com trama visível

Uma única pessoa, olhar direto na lente, expressão neutra de foto de identidade.
Cabeça e ombros centralizados, espaço acima da cabeça.
Fundo branco uniforme, flash de estúdio suave, lente 50–85 mm, f/5.6.
Fotografia nítida, realista, como retrato biométrico de DETRAN.

Sem óculos, chapéu, boné, texto, borda ou marca d'água.
`.trim();
}

export function cadastroParaRosto(apiData) {
  const d = apiData?.data?.pessoa?.dados || {};
  const nasc = d.NASC && d.NASC !== 'SEM RESULTADO' ? d.NASC : undefined;
  let sexo;
  try {
    sexo = normalizarSexo(d.SEXO && d.SEXO !== 'SEM RESULTADO' ? d.SEXO : undefined);
  } catch {
    sexo = undefined;
  }
  return { nascimento: nasc, sexo: sexo === 'mulher' ? 'F' : sexo === 'homem' ? 'M' : undefined };
}

export async function gerarRosto(dados = {}) {
  if (!openai) {
    throw new Error('Chave não encontrada: defina OPENAI_API_KEY (ou API_KEY_OPENAI) no arquivo .env');
  }

  const caracteristicas = sortearCaracteristicas({
    genero: normalizarSexo(dados.sexo ?? dados.genero),
    idade: dados.idade ?? idadeDeNascimento(dados.nascimento),
  });

  const resultado = await openai.images.generate({
    model: 'gpt-image-2',
    prompt: montarPrompt(caracteristicas),
    size: '1024x1536',
    quality: 'low',
    output_format: 'jpeg',
    n: 1,
  });

  const imagem = Buffer.from(resultado.data[0].b64_json, 'base64');
  const jpegBuffer = await sharp(imagem)
    .resize(354, 472, { fit: 'cover', position: 'top' })
    .jpeg({ quality: 90 })
    .withMetadata({ density: 300 })
    .toBuffer();

  await fs.mkdir(PASTA_ROSTOS, { recursive: true });
  const prefixo = caracteristicas.genero === 'homem' ? 'm' : caracteristicas.genero === 'mulher' ? 'f' : 'x';
  const arquivo = `${prefixo}-${crypto.randomUUID()}.jpg`;
  await fs.writeFile(path.join(PASTA_ROSTOS, arquivo), jpegBuffer);
  invalidarPoolCache();

  return { arquivo, buffer: jpegBuffer, caracteristicas, url: `/rostos/${arquivo}` };
}

// Ponto de entrada usado pela geração de documento: respeita USAR_GERADOS.
//   true  -> sorteia um rosto pronto do pool (sem OpenAI). Pool vazio cai pra geração.
//   false -> gera um rosto novo na OpenAI (comportamento antigo).
export async function obterRosto(dados = {}) {
  if (USAR_GERADOS) {
    let sexoNorm;
    try {
      sexoNorm = normalizarSexo(dados.sexo ?? dados.genero);
    } catch {
      sexoNorm = undefined;
    }
    const escolhido = await escolherDoPool(sexoNorm);
    if (escolhido) return escolhido;
    if (!openai) {
      throw new Error(
        'USAR_GERADOS=true, mas o pool de rostos está vazio e não há OPENAI_API_KEY para gerar. '
        + 'Gere alguns rostos (USAR_GERADOS=false) ou monte o volume de ./rostos.',
      );
    }
    // Pool vazio e OpenAI disponível: gera pra não travar o documento.
  }
  return gerarRosto(dados);
}
