import express from "express";
import fs from "node:fs/promises";
import path from "node:path";
import { gerarSelfie, PASTA_SAIDA, PASTA_DOCS, PASTA_ROSTOS } from "./gerar.js";

const app = express();
const PORTA = Number(process.env.PORT || 3211);

const ORIGENS = {
  docs: PASTA_DOCS,
  rostos: PASTA_ROSTOS,
};

app.use(express.json());
app.use(express.static(path.join(import.meta.dirname, "public")));
app.use("/selfies", express.static(PASTA_SAIDA));
app.use("/origem/docs", express.static(PASTA_DOCS));
app.use("/origem/rostos", express.static(PASTA_ROSTOS));

async function listarPasta(origem) {
  const pasta = ORIGENS[origem];
  let nomes = [];
  try {
    nomes = await fs.readdir(pasta);
  } catch (erro) {
    if (erro.code === "ENOENT") return [];
    throw erro;
  }
  const fotos = nomes.filter((nome) => {
    if (!/\.(jpe?g|png|webp)$/i.test(nome)) return false;
    if (origem === "docs") return nome.startsWith("rosto-");
    return true;
  });
  const itens = await Promise.all(
    fotos.map(async (arquivo) => ({
      origem,
      arquivo,
      url: `/origem/${origem}/${arquivo}`,
      criadoEm: (await fs.stat(path.join(pasta, arquivo))).mtimeMs,
    })),
  );
  return itens;
}

app.get("/api/rostos", async (_req, res) => {
  try {
    const lista = [...(await listarPasta("docs")), ...(await listarPasta("rostos"))];
    lista.sort((a, b) => b.criadoEm - a.criadoEm);
    res.json(lista);
  } catch (erro) {
    res.status(500).json({ sucesso: false, erro: erro.message });
  }
});

app.get("/api/selfies", async (_req, res) => {
  try {
    const nomes = (await fs.readdir(PASTA_SAIDA)).filter((nome) => nome.endsWith(".jpg"));
    const lista = await Promise.all(
      nomes.map(async (arquivo) => ({
        arquivo,
        url: `/selfies/${arquivo}`,
        criadoEm: (await fs.stat(path.join(PASTA_SAIDA, arquivo))).mtimeMs,
      })),
    );
    res.json(lista.sort((a, b) => b.criadoEm - a.criadoEm));
  } catch (erro) {
    if (erro.code === "ENOENT") return res.json([]);
    res.status(500).json({ sucesso: false, erro: erro.message });
  }
});

app.post("/api/selfie", async (req, res) => {
  try {
    const origem = String(req.body?.origem || "");
    const arquivo = path.basename(String(req.body?.arquivo || ""));
    const pasta = ORIGENS[origem];
    if (!pasta || !arquivo) {
      return res.status(400).json({ sucesso: false, erro: "Escolha um rosto já gerado." });
    }
    const foto = path.join(pasta, arquivo);
    const saida = await gerarSelfie(foto);
    res.json({
      sucesso: true,
      url: `/selfies/${saida.arquivo}`,
      roupa: saida.roupa,
      cenario: saida.cenario,
      luz: saida.luz,
      enquadramento: saida.enquadramento,
    });
  } catch (erro) {
    console.error(erro);
    res.status(500).json({ sucesso: false, erro: erro.message });
  }
});

app.listen(PORTA, "127.0.0.1", () => {
  console.log(`Gerador de selfie em http://localhost:${PORTA}`);
});
