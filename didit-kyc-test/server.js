import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';

import { initSchema, recordCpfConsulta, listApiTokens } from './src/db.js';
import { lookupCpfLocal, salvarPlanilha, PlanilhaValidationError } from './src/services/cadastroLocal.js';
import { requireBearerToken, rateLimit } from './src/middleware/auth.js';
import { gerarRosto, obterRosto, idadeDeNascimento, RostoValidationError, PASTA_ROSTOS } from './src/services/rostoGenerator.js';
import { generateDocumentoImages } from './src/services/documentGenerator.js';
import { ladoScaneadoPdf } from './src/services/documentoPdf.js';
import { inferSexoPorNome } from './src/services/sexoPorNome.js';

const app = express();
const port = Number(process.env.PORT || 3000);

app.use(express.json());

// Pasta onde os PDFs gerados são salvos (dois por documento: frente e verso) e
// servidos. Configurável via DOCUMENTOS_DIR; padrão: ./documentos.
const DOCUMENTOS_DIR = process.env.DOCUMENTOS_DIR || path.join(process.cwd(), 'documentos');
app.use('/documentos', express.static(DOCUMENTOS_DIR));

function slugNome(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || 'sem-nome';
}

// Página de demo (public/) — desligada por padrão. Em produção só os /api/* importam.
const serveFrontend = process.env.SERVE_FRONTEND === 'true';
if (serveFrontend) {
  app.get(['/', '/index.html'], (_req, res) => {
    const html = fs.readFileSync(path.join(process.cwd(), 'public', 'index.html'), 'utf-8');
    const withToken = html.replace(
      '</head>',
      `<script>window.API_TOKEN = ${JSON.stringify(process.env.DEMO_API_TOKEN || '')};</script>\n</head>`,
    );
    res.type('html').send(withToken);
  });
  app.use(express.static('public'));
  app.use('/rostos', express.static(PASTA_ROSTOS));
}

const cpfLookupRateLimit = rateLimit({ windowMs: 60_000, max: Number(process.env.CPF_LOOKUP_RATE_MAX || 0) || 10_000 });

// Limite de geração simultânea de documentos. O canvas A4 é pesado e Node é
// single-thread: sem limite, 1000 requests disputam 1 core e tudo serializa
// lento. Com o limite, N geram por vez e o resto espera na fila (em memória),
// sem travar o event loop nem brigar por CPU. Ajuste via DOC_CONCURRENCY.
function criarLimite(max) {
  let ativos = 0;
  const fila = [];
  const proximo = () => {
    if (ativos >= max || fila.length === 0) return;
    ativos += 1;
    const { fn, resolve, reject } = fila.shift();
    Promise.resolve()
      .then(fn)
      .then(resolve, reject)
      .finally(() => {
        ativos -= 1;
        proximo();
      });
  };
  return (fn) => new Promise((resolve, reject) => {
    fila.push({ fn, resolve, reject });
    proximo();
  });
}
const limiteDoc = criarLimite(Number(process.env.DOC_CONCURRENCY) || 4);

// Upload da planilha de cadastros. O nome original é livre; o arquivo fica em
// data/base.<ext> e passa a ser a base do /api/cpf e do /api/documento.
const uploadPlanilha = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

function parseCpfParam(req, res) {
  const cpfDigits = String(req.query.cpf || '').replace(/\D/g, '');
  if (cpfDigits.length !== 11) {
    res.status(400).json({ error: 'CPF inválido.' });
    return null;
  }
  return cpfDigits;
}

function normalizarNascimento(valor) {
  const texto = String(valor ?? '').trim();
  const iso = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return texto;
}

function escolherTipo(valor) {
  const tipo = String(valor || '').toLowerCase();
  if (tipo === 'rg' || tipo === 'cnh') return tipo;
  return Math.random() < 0.5 ? 'cnh' : 'rg';
}

// Monta frente e verso a partir dos três dados e devolve os caminhos dos PDFs.
async function emitirDocumento({ cpfDigits, nome, nascimento, tipo, comFoto }) {
  const pessoa = {
    dados: { NOME: nome, NASC: nascimento, CPF: cpfDigits },
  };
  if (tipo === 'cnh') {
    pessoa.cnh = [{ NUMERO_CNH: String(Math.floor(10000000000 + Math.random() * 90000000000)) }];
  }
  const apiData = { data: { pessoa } };

  let fotoBuffer = null;
  if (comFoto) {
    try {
      const sexo = inferSexoPorNome(nome);
      const rosto = await obterRosto({ nascimento, sexo });
      fotoBuffer = rosto.buffer;
    } catch (error) {
      console.error('Falha ao gerar foto 3x4; documento sai sem retrato:', error.message);
    }
  }

  const { frenteBuffer, versoBuffer, documentType } =
    await generateDocumentoImages(cpfDigits, apiData, fotoBuffer);

  const [pdfFrente, pdfVerso] = await Promise.all([
    ladoScaneadoPdf(frenteBuffer),
    ladoScaneadoPdf(versoBuffer),
  ]);

  const base = `${slugNome(nome)}-${cpfDigits}`;
  const pasta = path.join(DOCUMENTOS_DIR, base);
  await fs.promises.mkdir(pasta, { recursive: true });
  const arqFrente = `${base}-frente.pdf`;
  const arqVerso = `${base}-verso.pdf`;
  await Promise.all([
    fs.promises.writeFile(path.join(pasta, arqFrente), pdfFrente),
    fs.promises.writeFile(path.join(pasta, arqVerso), pdfVerso),
  ]);

  recordCpfConsulta(cpfDigits, 'documento', true, { documentType, comFoto: Boolean(fotoBuffer) })
    .catch((error) => console.error('Falha ao registrar geração de documento:', error.message));

  return {
    sucesso: true,
    tipo: documentType === 'rg' ? 'RG' : 'CNH',
    cpf: cpfDigits,
    nome,
    comFoto: Boolean(fotoBuffer),
    frente: `/documentos/${encodeURIComponent(base)}/${encodeURIComponent(arqFrente)}`,
    verso: `/documentos/${encodeURIComponent(base)}/${encodeURIComponent(arqVerso)}`,
  };
}

// ===================== Endpoints =====================

// Substitui a base de cadastros. Campo multipart "arquivo"; o nome pode ser
// qualquer um (.xlsx, .xls, .csv ou .txt). Vale na hora, sem reiniciar.
app.post('/api/cadastros', requireBearerToken, (req, res, next) => {
  uploadPlanilha.single('arquivo')(req, res, (error) => {
    if (error) {
      error.status = 400;
      if (error.code === 'LIMIT_FILE_SIZE') error.message = 'Planilha maior que 20 MB.';
      return next(error);
    }
    next();
  });
}, (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Envie a planilha no campo "arquivo".' });
    }
    const info = salvarPlanilha(req.file.buffer, req.file.originalname);
    res.json({ sucesso: true, ...info });
  } catch (error) {
    if (error instanceof PlanilhaValidationError) return next(error);
    next(error);
  }
});

// Consulta o CPF na planilha enviada em POST /api/cadastros
// e devolve { cpf, nome, nascimento }.
app.get('/api/cpf', requireBearerToken, cpfLookupRateLimit, async (req, res, next) => {
  try {
    const cpfDigits = parseCpfParam(req, res);
    if (!cpfDigits) return;

    const result = lookupCpfLocal(cpfDigits);
    recordCpfConsulta(cpfDigits, 'local', result.found, result.found ? result.data : null)
      .catch((error) => console.error('Falha ao registrar consulta de CPF (local):', error.message));

    if (!result.found) return res.status(404).json({ success: false, message: result.message });
    res.json(result.data);
  } catch (error) { next(error); }
});

// Gera uma foto 3x4 sintética (OpenAI gpt-image) a partir de nascimento + sexo.
// Cada chamada custa crédito — Bearer obrigatório. Validação (data/sexo) acontece
// ANTES da OpenAI. Ver src/services/rostoGenerator.js.
app.post('/api/gerar-rosto', requireBearerToken, async (req, res) => {
  try {
    const { nascimento, sexo } = req.body ?? {};
    const { arquivo, caracteristicas } = await gerarRosto({ nascimento, sexo });
    res.json({ sucesso: true, url: `/rostos/${arquivo}`, caracteristicas });
  } catch (error) {
    if (error instanceof RostoValidationError || error.status === 400) {
      return res.status(400).json({ sucesso: false, erro: error.message });
    }
    console.error(error);
    res.status(500).json({ sucesso: false, erro: error.message });
  }
});

// A outra app manda a linha da planilha e recebe frente e verso.
//   { "cpf", "nome", "data_nascimento", "tipo"?: "rg"|"cnh", "foto"?: false }
// Sem tipo, sorteia RG ou CNH. foto false (ou ?foto=0) pula o retrato.
app.post('/api/documento', requireBearerToken, cpfLookupRateLimit, async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const cpfDigits = String(body.cpf || '').replace(/\D/g, '');
    const nome = String(body.nome || '').trim();
    const nascimento = normalizarNascimento(body.data_nascimento ?? body.nascimento);
    if (cpfDigits.length !== 11) return res.status(400).json({ error: 'CPF inválido.' });
    if (!nome) return res.status(400).json({ error: 'Nome obrigatório.' });
    if (!nascimento) return res.status(400).json({ error: 'data_nascimento obrigatória. Use DD/MM/AAAA.' });
    try {
      idadeDeNascimento(nascimento);
    } catch (error) {
      if (error instanceof RostoValidationError) return res.status(400).json({ error: error.message });
      throw error;
    }

    const comFoto = body.foto !== false && body.foto !== 0 && String(body.foto) !== '0' && req.query.foto !== '0';
    const payload = await limiteDoc(() => emitirDocumento({
      cpfDigits,
      nome,
      nascimento,
      tipo: escolherTipo(body.tipo ?? req.query.tipo),
      comFoto,
    }));
    res.json(payload);
  } catch (error) { next(error); }
});

// Mesmo documento, lendo cpf/nome/nascimento da planilha já enviada.
//   ?foto=0 pula o retrato. ?tipo=rg ou ?tipo=cnh força o modelo.
app.get('/api/documento', requireBearerToken, cpfLookupRateLimit, async (req, res, next) => {
  try {
    const cpfDigits = parseCpfParam(req, res);
    if (!cpfDigits) return;

    const cadastro = lookupCpfLocal(cpfDigits);
    if (!cadastro.found) return res.status(404).json({ success: false, message: cadastro.message });

    const payload = await limiteDoc(() => emitirDocumento({
      cpfDigits,
      nome: cadastro.data.nome,
      nascimento: cadastro.data.nascimento,
      tipo: escolherTipo(req.query.tipo),
      comFoto: req.query.foto !== '0',
    }));
    res.json(payload);
  } catch (error) { next(error); }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(error.status || 500).json({
    error: error.message || 'Erro interno.',
    details: error.details,
  });
});

if (serveFrontend && !process.env.DEMO_API_TOKEN?.trim()) {
  console.warn(
    '⚠️  DEMO_API_TOKEN não está definida — a página de demo (public/) não vai conseguir ' +
      'autenticar nas chamadas /api/*. Crie um token com `npm run token:create -- "Demo local"` ' +
      'e coloque no .env.',
  );
}
if (!(process.env.OPENAI_API_KEY || process.env.API_KEY_OPENAI)) {
  console.warn('⚠️  OPENAI_API_KEY não está definida — POST /api/gerar-rosto vai falhar.');
}

initSchema()
  .then(async () => {
    const tokens = await listApiTokens();
    if (tokens.filter((t) => !t.revoked_at).length === 0) {
      console.warn(
        '⚠️  Nenhum token de API ativo cadastrado ainda — todo /api/* vai responder 401. ' +
          'Crie o primeiro com `npm run token:create -- "Nome do cliente"`.',
      );
    }
    app.listen(port, () => {
      console.log(serveFrontend
        ? `API + demo em http://localhost:${port}`
        : `API em http://localhost:${port} (front desligado)`);
    });
  })
  .catch((error) => {
    console.error('Falha ao inicializar o schema do Postgres (DATABASE_URL configurada?):', error.message);
    process.exit(1);
  });
