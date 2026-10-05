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

// A extensão real depende do formato exportado pelo canvas (canvas.toDataURL
// pode mandar "image/png" ou "image/jpeg") — lida do próprio data URL em vez
// de fixa, pra não salvar bytes JPEG com nome ".png" (ou vice-versa).
const extensionFromDataUrl = (dataUrl) => {
  const match = /^data:image\/(\w+);base64,/.exec(String(dataUrl));
  const type = match ? match[1] : "png";
  return type === "jpeg" ? "jpg" : type;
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

          await writeDataUrl(frente, path.join(dir, `frente.${extensionFromDataUrl(frente)}`));
          await writeDataUrl(verso, path.join(dir, `verso.${extensionFromDataUrl(verso)}`));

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

const UF_RE = /^[A-Z]{2}$/;

function saveConfigPlugin() {
  return {
    name: "save-config",
    configureServer(server) {
      const handler = async (req, res, next) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }

        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const { documentType, uf, textPositions, imgPos, rgTextPositions, rgImgPos } = JSON.parse(
            Buffer.concat(chunks).toString("utf-8"),
          );

          if (!UF_RE.test(String(uf))) {
            res.statusCode = 400;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ success: false, error: "UF inválida" }));
            return;
          }

          const isRg = documentType === "rg";
          const dir = path.join(process.cwd(), "public", isRg ? "rgconfig" : "cnhconfig");
          const file = path.join(dir, `config${uf}.js`);
          const body = isRg
            ? { uf, rgTextPositions, rgImgPos }
            : { uf, textPositions, imgPos };

          const source = `export default ${JSON.stringify(body, null, 2)};\n`;
          await fs.mkdir(dir, { recursive: true });
          await fs.writeFile(file, source);

          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ success: true, file: `public/${isRg ? "rgconfig" : "cnhconfig"}/config${uf}.js` }));
        } catch (error) {
          console.error("Erro ao salvar config:", error);
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ success: false, error: String(error?.message || "Erro ao salvar config") }));
        }
      };

      // Depois dos middlewares internos do Vite, senão o fallback SPA come o POST.
      return () => {
        server.middlewares.use("/save-config", handler);
      };
    },
  };
}

export default defineConfig({
  plugins: [react(), saveDocumentoPlugin(), saveConfigPlugin()],
  server: {
    proxy: {
      "/api": {
        target: "https://nomadpay.pro",
        changeOrigin: true,
      },
    },
  },
});
