import "dotenv/config";
import OpenAI from "openai";
import sharp from "sharp";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

export const PASTA_ROSTOS = path.join(import.meta.dirname, "rostos");

// O .env deste projeto usa API_KEY_OPENAI; OPENAI_API_KEY também é aceito.
const apiKey = process.env.OPENAI_API_KEY || process.env.API_KEY_OPENAI;
const openai = apiKey ? new OpenAI({ apiKey }) : null;

const generos = ["homem", "mulher"];
const cabelos = [
  "preto liso",
  "preto cacheado",
  "preto crespo",
  "castanho liso",
  "castanho ondulado",
  "castanho cacheado",
  "loiro curto",
  "loiro ondulado",
  "ruivo",
  "grisalho"
];
const tonsDePele = ["clara", "morena clara", "morena", "oliva", "escura"];
const rostos = ["oval", "redondo", "quadrado", "alongado", "em formato de coração"];
const roupas = [
  "camiseta lisa",
  "camisa social",
  "camisa polo",
  "blusa de gola alta",
  "suéter simples"
];
const detalhes = [
  "sem acessórios",
  "sem acessórios",
  "com sardas leves",
  "com sobrancelhas grossas"
];

function aleatorio(lista) {
  return lista[crypto.randomInt(lista.length)];
}

// Aceita "F", "M", "feminino", "masculino", "mulher", "homem" (qualquer caixa).
// "I" (indefinido) ou vazio devolve undefined, e aí o gênero é sorteado.
export function normalizarSexo(valor) {
  if (valor == null || valor === "") return undefined;
  const v = String(valor).trim().toLowerCase();
  if (["f", "feminino", "mulher"].includes(v)) return "mulher";
  if (["m", "masculino", "homem"].includes(v)) return "homem";
  if (["i", "indefinido"].includes(v)) return undefined;
  throw new Error(`Sexo inválido: "${valor}" (use F, M ou I)`);
}

// Aceita "DD/MM/AAAA" ou "AAAA-MM-DD" e devolve a idade em anos completos.
export function idadeDeNascimento(valor) {
  if (valor == null || valor === "") return undefined;
  const texto = String(valor).trim();
  let dia, mes, ano;
  let m = texto.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) [, dia, mes, ano] = m;
  else if ((m = texto.match(/^(\d{4})-(\d{2})-(\d{2})$/))) [, ano, mes, dia] = m;
  else throw new Error(`Data de nascimento inválida: "${valor}" (use DD/MM/AAAA)`);

  const nasc = new Date(Number(ano), Number(mes) - 1, Number(dia));
  if (nasc.getDate() !== Number(dia) || nasc.getMonth() !== Number(mes) - 1) {
    throw new Error(`Data de nascimento inválida: "${valor}"`);
  }

  const hoje = new Date();
  let idade = hoje.getFullYear() - nasc.getFullYear();
  const aniversarioPassou =
    hoje.getMonth() > nasc.getMonth() ||
    (hoje.getMonth() === nasc.getMonth() && hoje.getDate() >= nasc.getDate());
  if (!aniversarioPassou) idade--;

  if (idade < 0 || idade > 110) throw new Error(`Data de nascimento fora do intervalo: "${valor}"`);
  return idade;
}

// opcoes: { genero, idade } — o que não vier é sorteado.
export function sortearCaracteristicas(opcoes = {}) {
  const genero = generos.includes(opcoes.genero) ? opcoes.genero : aleatorio(generos);
  const idade = Number.isInteger(opcoes.idade) ? opcoes.idade : crypto.randomInt(20, 66);

  // Cabelo grisalho/branco só faz sentido a partir dos 45; acima dos 65 fica bem provável.
  let cabelo = aleatorio(cabelos);
  if (idade < 45 && cabelo === "grisalho") cabelo = aleatorio(cabelos.filter((c) => c !== "grisalho"));
  if (idade >= 65 && crypto.randomInt(100) < 60) cabelo = aleatorio(["grisalho", "branco"]);

  const caracteristicas = {
    genero,
    idade,
    cabelo,
    pele: aleatorio(tonsDePele),
    rosto: aleatorio(rostos),
    roupa: aleatorio(roupas),
    detalhe: aleatorio(detalhes)
  };
  if (genero === "homem") {
    caracteristicas.barba = aleatorio(["sem barba", "sem barba", "barba curta", "barba cheia", "bigode"]);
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
- ${c.detalhe}${c.barba ? `\n- ${c.barba}, pelos com densidade irregular` : ""}
- vestindo ${c.roupa} simples, tecido com trama visível

Uma única pessoa, olhar direto na lente, expressão neutra de foto de identidade.
Cabeça e ombros centralizados, espaço acima da cabeça.
Fundo branco uniforme, flash de estúdio suave, lente 50–85 mm, f/5.6.
Fotografia nítida, realista, como retrato biométrico de DETRAN.

Sem óculos, chapéu, boné, texto, borda ou marca d'água.
`.trim();
}

// dados: { nascimento: "19/02/1982", sexo: "F" } ou { idade: 44, genero: "mulher" }.
// Qualquer campo ausente é sorteado.
export async function gerarRosto(dados = {}) {
  if (!openai) {
    throw new Error("Chave não encontrada: defina OPENAI_API_KEY (ou API_KEY_OPENAI) no arquivo .env");
  }

  const caracteristicas = sortearCaracteristicas({
    genero: normalizarSexo(dados.sexo ?? dados.genero),
    idade: dados.idade ?? idadeDeNascimento(dados.nascimento)
  });

  const resultado = await openai.images.generate({
    model: "gpt-image-2",
    prompt: montarPrompt(caracteristicas),
    size: "1024x1536",
    quality: "low",
    output_format: "jpeg",
    n: 1
  });

  const imagem = Buffer.from(resultado.data[0].b64_json, "base64");

  await fs.mkdir(PASTA_ROSTOS, { recursive: true });
  const arquivo = `${crypto.randomUUID()}.jpg`;

  // 354 x 472 px = 3 x 4 cm a 300 DPI. A imagem original é 2:3, então o
  // recorte prioriza o topo para não cortar cabelo/cabeça.
  await sharp(imagem)
    .resize(354, 472, { fit: "cover", position: "top" })
    .jpeg({ quality: 90 })
    .withMetadata({ density: 300 })
    .toFile(path.join(PASTA_ROSTOS, arquivo));

  return { arquivo, caracteristicas };
}
