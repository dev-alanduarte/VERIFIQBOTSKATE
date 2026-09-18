import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs/promises";
import path from "node:path";

const slugify = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "") || "sem-nome";

const writeDataUrl = async (dataUrl, filePath) => {
  const base64 = String(dataUrl).replace(/^data:image\/\w+;base64,/, "");
  await fs.writeFile(filePath, Buffer.from(base64, "base64"));
};

function saveDocumentoPlugin() {
  return {
    name: "save-documento",
    configureServer(server) {
      server.middlewares.use("/save-documento", async (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }

        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const { nome, frente, verso } = JSON.parse(Buffer.concat(chunks).toString("utf-8"));

          if (!nome || !frente || !verso) {
            res.statusCode = 400;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ success: false, error: "Dados incompletos" }));
            return;
          }

          const slug = slugify(nome);
          const dir = path.join(process.cwd(), "public", "documentos", slug);
          await fs.mkdir(dir, { recursive: true });

          await writeDataUrl(frente, path.join(dir, "frente.png"));
          await writeDataUrl(verso, path.join(dir, "verso.png"));

          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ success: true, folder: `public/documentos/${slug}` }));
        } catch (error) {
          console.error("Erro ao salvar documento:", error);
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ success: false, error: "Erro ao salvar documento" }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), saveDocumentoPlugin()],
  server: {
    proxy: {
      "/api": {
        target: "https://nomadpay.pro",
        changeOrigin: true,
      },
    },
  },
});
