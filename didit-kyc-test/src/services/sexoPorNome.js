// Inferência de sexo (M/F) pelo primeiro nome — a base local não tem esse campo,
// mas a foto 3x4 precisa dele pra combinar com o nome. Heurística:
//   1) nome na lista de femininos conhecidos          -> F
//   2) termina em "a" (e não é exceção masculina)      -> F
//   3) caso contrário                                  -> M
// Não é perfeito (nome é ambíguo em geral), mas acerta a grande maioria dos nomes
// brasileiros. Quando a base passar a ter sexo de verdade, é só passar direto.

function normalizar(nome) {
  return String(nome || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toUpperCase()
    .split(/\s+/)[0] || '';
}

// Femininos que NÃO terminam em "a" (os que terminam em "a" já caem na regra 2),
// mais alguns comuns pra acelerar.
const FEMININOS = new Set([
  'ISABEL', 'RAQUEL', 'RAFAELA', 'BEATRIZ', 'ESTER', 'ESTHER', 'CARMEM', 'CARMEN',
  'MIRIAM', 'MYRIAM', 'RUTE', 'RUTH', 'AGNES', 'DORIS', 'MARLENE', 'DULCE', 'ALICE',
  'ELAINE', 'ELIANE', 'IVONE', 'YASMIN', 'JASMIN', 'DARLENE', 'CLEIDE', 'HELOISE',
  'HELOISA', 'DENISE', 'LUCE', 'INES', 'INEZ', 'MERCEDES', 'LOURDES',
  'SOLANGE', 'ADENILDE', 'NUBIA', 'JANAINA', 'TAIS', 'THAIS', 'LAIS', 'IRIS',
  'CLARICE', 'EDITH', 'JUDITH', 'LILIAN', 'LILIANE', 'ISIS', 'ISADORA',
  'ANNE', 'EVELYN', 'KETLIN', 'KETELIN', 'NICOLE', 'MICHELLE', 'ESTELLE', 'JAQUELINE',
  'JACQUELINE', 'GERALDINE', 'CAROLINE', 'CAROL', 'BIANCA', 'LUANE', 'LUANA',
  'DAIANE', 'DAYANE', 'SUELLEN', 'SUELEN', 'KAREN', 'KAREM', 'HELEN', 'ELLEN',
  'GABRIELLE', 'ISABELLE', 'DANIELLE', 'ESTEFANE', 'STEFANE', 'LORRAINE',
]);

// Nomes masculinos que terminam em "a".
const MASCULINOS_EXCECAO_A = new Set([
  'KAUA', 'CAUA', 'LUCA', 'JUCA', 'NICOLA', 'JONA', 'IESUA', 'JOSHUA', 'JOSUA',
  'NOA', 'AKITA', 'DIMA', 'SACHA', 'SASHA', 'BARNABA', 'ELISHA', 'ILIA',
]);

export function inferSexoPorNome(nome) {
  const primeiro = normalizar(nome);
  if (!primeiro) return undefined;
  if (FEMININOS.has(primeiro)) return 'F';
  if (primeiro.endsWith('A') && !MASCULINOS_EXCECAO_A.has(primeiro)) return 'F';
  return 'M';
}
