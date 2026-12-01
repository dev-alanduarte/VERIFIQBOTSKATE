// Fonte local de cadastros. Planilha do modelo:
//   cpf | nome | data_nascimento | email | senha | senha_email | proxy
// CPF e data ficam como texto na planilha (o zero à esquerda não some).
// As colunas email em diante podem vir vazias. Também aceita o .txt antigo
// (CPF, nome e nascimento separados por TAB).
//
// Caminho: env CADASTROS_FILE. Sem ela, usa data/modelo.xlsx, depois
// data/cadastros.xlsx, depois data/cadastros.txt.
import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';

const DATA_DIR = path.join(process.cwd(), 'data');
const DEFAULT_MODELO = path.join(DATA_DIR, 'modelo.xlsx');
const DEFAULT_XLSX = path.join(DATA_DIR, 'cadastros.xlsx');
const DEFAULT_TXT = path.join(DATA_DIR, 'cadastros.txt');

const ALIASES = {
  cpf: ['cpf', 'documento', 'doc'],
  nome: ['nome', 'nome completo', 'name'],
  nascimento: ['nascimento', 'nasc', 'data de nascimento', 'data nascimento', 'data_nascimento', 'dn'],
};

function cadastrosFile() {
  if (process.env.CADASTROS_FILE) return process.env.CADASTROS_FILE;
  if (fs.existsSync(DEFAULT_MODELO)) return DEFAULT_MODELO;
  if (fs.existsSync(DEFAULT_XLSX)) return DEFAULT_XLSX;
  return DEFAULT_TXT;
}

export function normalizeCpf(value) {
  return String(value ?? '').replace(/\D/g, '').padStart(11, '0');
}

function normHeader(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .trim();
}

function formatNascimento(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const d = String(value.getUTCDate()).padStart(2, '0');
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    return `${d}/${m}/${value.getUTCFullYear()}`;
  }
  const texto = String(value ?? '').trim();
  const iso = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return texto;
}

function columnMap(headerRow) {
  const headers = headerRow.map(normHeader);
  const idx = {};
  for (const [key, aliases] of Object.entries(ALIASES)) {
    const found = headers.findIndex((header) => aliases.includes(header));
    if (found >= 0) idx[key] = found;
  }
  if (idx.cpf == null || idx.nome == null) return null;
  return { cpf: idx.cpf, nome: idx.nome, nascimento: idx.nascimento ?? 2 };
}

function readMatrix(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.txt') {
    return fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((linha) => linha.trim())
      .map((linha) => linha.split('\t'));
  }

  const workbook = XLSX.readFile(file, { cellDates: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) return [];
  return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
}

export function findCadastro(matrix, cpfDigits) {
  const alvo = normalizeCpf(cpfDigits);
  if (!matrix.length) return null;

  const mapped = columnMap(matrix[0]);
  const rows = mapped ? matrix.slice(1) : matrix;
  const cols = mapped || { cpf: 0, nome: 1, nascimento: 2 };

  for (const row of rows) {
    if (!row || !row.some((cell) => String(cell ?? '').trim())) continue;
    const cpf = normalizeCpf(row[cols.cpf]);
    if (cpf === '00000000000') continue;
    if (cpf === alvo) {
      return {
        cpf: alvo,
        nome: String(row[cols.nome] ?? '').trim(),
        nascimento: formatNascimento(row[cols.nascimento]),
      };
    }
  }
  return null;
}

// Relê o arquivo a cada consulta (sem cache): a base é editada à mão,
// então uma linha nova vale na hora, sem reiniciar o servidor.
export function lookupCpfLocal(cpfDigits) {
  const file = cadastrosFile();

  let matrix;
  try {
    matrix = readMatrix(file);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { found: false, message: `Base de cadastros não encontrada em ${file}.` };
    }
    throw error;
  }

  const data = findCadastro(matrix, cpfDigits);
  if (!data) return { found: false, message: 'CPF não encontrado na base local.' };
  return { found: true, data };
}
