import dotenv from "dotenv";
import OpenAI, { toFile } from "openai";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const raiz = import.meta.dirname;
for (const arquivo of [".env", "../.env", "../GERADORDEFOTO/.env"]) {
  dotenv.config({ path: path.join(raiz, arquivo) });
}

const apiKey = process.env.OPENAI_API_KEY || process.env.API_KEY_OPENAI;
const client = apiKey ? new OpenAI({ apiKey }) : null;

export const PASTA_SAIDA = path.join(raiz, "fotos_geradas");
export const PASTA_DOCS = path.join(raiz, "..", "docs");
export const PASTA_ROSTOS = path.join(raiz, "..", "rostos");

const ROUPAS = [
  "camiseta básica amassada",
  "camiseta lisa de algodão",
  "camisa polo casual",
  "camisa social com a gola aberta e manga dobrada",
  "moletom simples",
  "jaqueta jeans aberta sobre uma camiseta",
  "blusa de manga comprida",
  "regata comum",
  "camisa de linho leve",
  "suéter de malha fina",
];

const CENARIOS = [
  "sala de estar com sofá e uma janela atrás",
  "quarto com cama desarrumada ao fundo",
  "cozinha de casa, com armário e bancada",
  "varanda com grade e um pouco de rua atrás",
  "calçada de rua, com parede e plantas",
  "dentro de um carro, banco e teto visíveis",
  "corredor de apartamento, porta e parede atrás",
  "cafeteria, mesa e cadeira desfocadas",
  "quintal ou jardim de casa durante o dia",
  "escritório simples, cadeira e monitor ao fundo",
];

const LUZES = [
  "luz de janela de dia, um lado do rosto um pouco mais claro",
  "luz de lâmpada de teto, um pouco amarelada",
  "fim de tarde, sol entrando de lado",
  "dia nublado, luz chapada de rua",
  "luz mista de janela e abajur",
];

const ENQUADRAMENTOS = [
  "selfie frontal com braço esticado, rosto em destaque, ombros e peito visíveis, perspectiva natural de celular",
  "selfie com celular um pouco acima dos olhos, rosto inclinado levemente para cima, braço segurando o aparelho parcialmente visível",
  "selfie inclinada para um lado, rosto ligeiramente fora do centro, ombro mais próximo da câmera",
  "selfie de meio corpo curto, cabeça, tronco e parte do ambiente, braço estendido em direção à câmera",
  "selfie bem próxima do rosto, perspectiva de câmera frontal, parte do antebraço aparecendo no canto inferior",
  "selfie de cima para baixo, celular segurado acima da testa, postura descontraída e natural",
  "selfie com câmera ligeiramente abaixo dos olhos, rosto olhando para a lente, peito e ombros no quadro",
  "selfie em ângulo de três quartos, cabeça virada levemente para um lado, olhos olhando para a câmera frontal",
  "selfie com o corpo levemente virado e o rosto voltado para a câmera, braço estendido em primeiro plano",
  "selfie espontânea com o rosto deslocado para a direita, mostrando mais do ambiente de um lado",
  "selfie espontânea com o rosto deslocado para a esquerda, ombro próximo da lente e perspectiva natural",
  "selfie feita sentado no sofá, celular segurado com uma mão, rosto e parte do tronco visíveis",
  "selfie em pé, braço esticado ligeiramente na diagonal, enquadramento mostrando cabeça, ombros e peito",
  "selfie de perto com a cabeça levemente inclinada, expressão natural e distância típica de smartphone",
  "selfie com o celular segurado um pouco mais longe, mostrando a cabeça, o tronco superior e o cenário",
  "selfie lateral suave, corpo em diagonal e rosto virado para a câmera, sem parecer foto profissional",
  "selfie com o braço aparecendo em uma das laterais, rosto centralizado e fundo residencial natural",
  "selfie casual tirada na altura dos olhos, ombros assimétricos e postura relaxada",
  "selfie em ambiente externo, braço esticado, luz natural e enquadramento espontâneo de celular",
  "selfie sentada em uma cafeteria, câmera frontal inclinada discretamente, rosto e parte do peito visíveis",
];




function aleatorio(lista) {
  return lista[crypto.randomInt(lista.length)];
}

function montarPrompt({ roupa, cenario, luz, enquadramento }) {
  return `
A imagem enviada é um retrato formal, tipo foto 3x4.
Transforme só a cena. O rosto tem que continuar o da mesma pessoa.

Mantenha formato do rosto, olhos, nariz, boca, cabelo, tom de pele,
idade e marcas. Não troque por outra pessoa e não embeleze.

Agora é uma selfie de celular, tirada pela própria pessoa agora:
câmera frontal, braço estendido, enquadramento imperfeito.
Não é estúdio, não é documento, não é fundo branco, não é pose de fotógrafo.

Roupa desta vez: ${roupa}.
Lugar: ${cenario}.
Luz: ${luz}.

Siga este enquadramento específico:
${enquadramento}

A posição da cabeça, do tronco, dos ombros e do braço
deve corresponder ao ângulo escolhido.

Use perspectiva natural de câmera frontal, com pequenas
distorções realistas de distância e proporção.

O braço pode aparecer parcialmente nas bordas ou no
primeiro plano, conforme a posição escolhida.

Varie a inclinação do celular, a distância do rosto,
a orientação do tronco e a posição da pessoa no quadro.

Não use tripé, fotógrafo externo, pose de estúdio,
enquadramento de documento ou composição publicitária.

Mantenha o aspecto casual, espontâneo e fotográfico
de uma selfie real.

Pareça foto de smartphone de verdade: pele com poro, leve granulação,
sombra normal, fundo do ambiente visível e um pouco fora de foco.
Olhar na lente do celular. Sem filtro, sem pele lisa de plástico,
sem mão extra, sem texto e sem marca d'água.
`.trim();
}

function escolherCena() {
  return {
    roupa: aleatorio(ROUPAS),
    cenario: aleatorio(CENARIOS),
    luz: aleatorio(LUZES),
    enquadramento: aleatorio(ENQUADRAMENTOS),
  };
}

async function editarParaSelfie(arquivoImagem, escolhas) {
  const resultado = await client.images.edit({
    model: "gpt-image-2",
    image: arquivoImagem,
    prompt: montarPrompt(escolhas),
    quality: "low",
    size: "1024x1536",
    output_format: "jpeg",
    n: 1,
  });
  const base64 = resultado.data?.[0]?.b64_json;
  if (!base64) throw new Error("A API não retornou a imagem.");
  return Buffer.from(base64, "base64");
}

// A foto 3x4 do documento entra aqui. Sai um JPEG de selfie da mesma pessoa,
// pra prova de vida — não reenvia o retrato formal.
export async function gerarSelfieDeBuffer(buffer, opcoes = {}) {
  if (!client) {
    throw new Error("Chave não encontrada: defina OPENAI_API_KEY ou API_KEY_OPENAI.");
  }
  if (!buffer?.length) throw new Error("Foto do documento vazia.");

  const escolhas = escolherCena();
  const jpeg = await editarParaSelfie(
    await toFile(buffer, "rosto.jpg", { type: "image/jpeg" }),
    escolhas,
  );

  const nomeArquivo = opcoes.arquivo || `selfie-${crypto.randomUUID().slice(0, 8)}.jpg`;
  let caminhoSaida = null;
  if (opcoes.salvar !== false) {
    caminhoSaida = opcoes.destino
      ? path.resolve(opcoes.destino)
      : path.join(PASTA_SAIDA, nomeArquivo);
    await fs.promises.mkdir(path.dirname(caminhoSaida), { recursive: true });
    await fs.promises.writeFile(caminhoSaida, jpeg);
  }

  return { buffer: jpeg, caminhoSaida, arquivo: nomeArquivo, ...escolhas };
}

export async function gerarSelfie(caminhoFoto, opcoes = {}) {
  const foto = path.resolve(caminhoFoto);
  if (!fs.existsSync(foto)) {
    throw new Error(`Foto não encontrada: ${foto}`);
  }
  const base = path.basename(foto, path.extname(foto)).replace(/^rosto-/, "");
  return gerarSelfieDeBuffer(await fs.promises.readFile(foto), {
    ...opcoes,
    arquivo: `selfie-${base}-${crypto.randomUUID().slice(0, 8)}.jpg`,
  });
}

const chamadoDireto = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(raiz, "gerar.js");
if (chamadoDireto) {
  const caminho = process.argv[2];
  if (!caminho) {
    console.error('Uso: node gerar.js "../docs/rosto-nome-cpf.jpg"');
    process.exit(1);
  }
  gerarSelfie(caminho)
    .then((saida) => {
      console.log(saida.caminhoSaida);
      console.log(saida.roupa, "|", saida.cenario);
      console.log(saida.enquadramento);
    })
    .catch((erro) => {
      console.error(erro.message);
      process.exit(1);
    });
}
