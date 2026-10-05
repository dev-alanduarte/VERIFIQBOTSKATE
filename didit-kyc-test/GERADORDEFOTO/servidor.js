import express from "express";
import fs from "node:fs/promises";
import path from "node:path";
import { gerarRosto, PASTA_ROSTOS } from "./gerador.js";

const app = express();
const PORTA = process.env.PORT || 3210;

app.use(express.json());
app.use(express.static(path.join(import.meta.dirname, "public")));
app.use("/rostos", express.static(PASTA_ROSTOS));

// Corpo (JSON, todos opcionais): { "nascimento": "19/02/1982", "sexo": "F" }
app.post("/api/gerar-rosto", async (req, res) => {
  const { nascimento, sexo } = req.body ?? {};
  try {
    const { arquivo, caracteristicas } = await gerarRosto({ nascimento, sexo });
    res.json({ sucesso: true, url: `/rostos/${arquivo}`, caracteristicas });
  } catch (erro) {
    // Erros de validação (data/sexo inválidos) são culpa do cliente, não do servidor.
    const codigo = /inválid|intervalo/.test(erro.message) ? 400 : 500;
    if (codigo === 500) console.error(erro);
    res.status(codigo).json({ sucesso: false, erro: erro.message });
  }
});

app.get("/api/rostos", async (req, res) => {
  try {
    const nomes = (await fs.readdir(PASTA_ROSTOS)).filter((n) => n.endsWith(".jpg"));
    const comData = await Promise.all(
      nomes.map(async (n) => ({
        url: `/rostos/${n}`,
        criadoEm: (await fs.stat(path.join(PASTA_ROSTOS, n))).mtimeMs
      }))
    );
    res.json(comData.sort((a, b) => b.criadoEm - a.criadoEm));
  } catch (erro) {
    if (erro.code === "ENOENT") return res.json([]);
    res.status(500).json({ erro: erro.message });
  }
});

// Só escuta em localhost: cada chamada custa dinheiro e não há autenticação.
app.listen(PORTA, "127.0.0.1", () => {
  console.log(`Gerador de rostos em http://localhost:${PORTA}`);
});
