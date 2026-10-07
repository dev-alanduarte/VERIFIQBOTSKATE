// Preview local do RG (só renderiza, não chama Didit nem OpenAI) pra ajustar
// visual/fontes antes dos testes pagos via /api/verificacao.
//
//   node scripts/preview-rg.js --consulta consulta.json --foto rosto.jpg \
//        --variantes RJ-real,SP-real --saida ./preview
//
// `--consulta` é a resposta de GET /api/consulta (usa o bloco nomad.data).
import fs from 'node:fs';
import path from 'node:path';
import { loadImage } from 'canvas';
import {
  RG_VARIANTES, buildRgDocumentData, renderRgDocumentoCanvas, cropCanvasHalf, RG_SPLIT_RATIO,
} from '../src/services/documentGenerator.js';

function arg(nome, padrao) {
  const i = process.argv.indexOf(`--${nome}`);
  if (i === -1) return padrao;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

const consultaPath = arg('consulta');
const fotoPath = arg('foto');
const saida = arg('saida', './preview-rg');
const nomes = String(arg('variantes', 'RJ-real')).split(',').map((s) => s.trim()).filter(Boolean);
if (!consultaPath || !fotoPath) {
  console.error('uso: --consulta consulta.json --foto rosto.jpg [--variantes a,b] [--saida dir]');
  process.exit(1);
}

const consulta = JSON.parse(fs.readFileSync(consultaPath, 'utf8'));
const apiData = consulta?.nomad?.data ?? consulta;
const cpf = String(apiData?.data?.pessoa?.dados?.CPF || '').replace(/\D/g, '');
const photo = await loadImage(fs.readFileSync(fotoPath));
fs.mkdirSync(saida, { recursive: true });

for (const nome of nomes) {
  const tuning = RG_VARIANTES[nome];
  if (!tuning) { console.log(`${nome}: variante desconhecida`); continue; }
  const { formData, moldeArquivo } = buildRgDocumentData(cpf, apiData, { molde: tuning.molde });
  const full = await renderRgDocumentoCanvas(formData, moldeArquivo, photo, tuning);
  const frente = cropCanvasHalf(full, 'top', RG_SPLIT_RATIO);
  const verso = cropCanvasHalf(full, 'bottom', RG_SPLIT_RATIO);
  fs.writeFileSync(path.join(saida, `${nome}-frente.png`), frente.toBuffer('image/png'));
  fs.writeFileSync(path.join(saida, `${nome}-verso.png`), verso.toBuffer('image/png'));
  console.log(`${nome.padEnd(10)} molde ${moldeArquivo} ${frente.width}x${frente.height} -> ${saida}`);
}
