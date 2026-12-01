// Fonte local de cadastros (CPF, Nome, Nascimento) — substitui a consulta a
// fornecedores externos (NomadPay/Legitimuz/FDX). Formato: uma linha por pessoa,
// campos separados por TAB:
//
//   CPF<TAB>Nome<TAB>DD/MM/AAAA
//
// Caminho padrão: data/cadastros.txt (sobrescreve com a env CADASTROS_FILE).
// Por enquanto é um .txt editado à mão; quando virar web, troque lookupCpfLocal
// por uma consulta ao banco mantendo o mesmo retorno { found, data }.
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_FILE = path.join(process.cwd(), 'data', 'cadastros.txt');

function cadastrosFile() {
  return process.env.CADASTROS_FILE || DEFAULT_FILE;
}

// Normaliza pra 11 dígitos — tolera CPF no txt sem o zero à esquerda (ex.: o
// Excel come o zero inicial) comparando sempre em cima dos 11 dígitos.
function normalizeCpf(value) {
  return String(value || '').replace(/\D/g, '').padStart(11, '0');
}

// Relê o arquivo a cada consulta (sem cache): a base é pequena e editada à mão,
// então uma linha nova vale na hora, sem reiniciar o servidor.
export function lookupCpfLocal(cpfDigits) {
  const alvo = normalizeCpf(cpfDigits);
  const file = cadastrosFile();

  let conteudo;
  try {
    conteudo = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { found: false, message: `Base de cadastros não encontrada em ${file}.` };
    }
    throw error;
  }

  for (const linha of conteudo.split(/\r?\n/)) {
    if (!linha.trim()) continue;
    const [cpfRaw, nome, nascimento] = linha.split('\t');
    if (normalizeCpf(cpfRaw) === alvo) {
      return {
        found: true,
        data: {
          cpf: alvo,
          nome: (nome || '').trim(),
          nascimento: (nascimento || '').trim(),
        },
      };
    }
  }

  return { found: false, message: 'CPF não encontrado na base local.' };
}
