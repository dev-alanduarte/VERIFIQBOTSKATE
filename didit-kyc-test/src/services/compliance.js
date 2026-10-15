import { checkCpfLegitimuz } from './legitimuz.js';

// Gate de compliance antes de gerar o documento (CNH/RG): apenas óbito bloqueia.
// PEP e situação cadastral irregular são informados mas não bloqueiam. Usa
// EXCLUSIVAMENTE a Legitimuz pra decidir — a NomadPay já teve casos de dizer que
// o titular está vivo pra um CPF que a Legitimuz já registra como falecido, então
// só a Legitimuz "bate o martelo" aqui, a NomadPay não conta.
//
// A consulta à Legitimuz é best-effort: se falhar, não estiver configurada
// (`LEGITIMUZ_API_KEY`), ou não encontrar o CPF, não bloqueia por causa disso —
// não dá pra confirmar nada, o que não é o mesmo que "está tudo bem".
//
// `httpStatus` é o status HTTP que o endpoint deve devolver quando `blocked`:
// 403 pra óbito/PEP (quem integra — a Nomad — já reconhece esses dois `reason`
// no 403 e rejeita a conta com o motivo certo) e 400 pra situação cadastral
// irregular. Esse último NÃO vai como 403 de propósito: pra Nomad, um 403 com
// `reason` desconhecido significa "fornecedor sem crédito/plano, tente de novo",
// e o usuário entrava num loop de confirmação de e-mail sem saída (caso do CPF
// com situação SUSPENSA em 15/10/2026). Como 400 ela já trata como "reprovado"
// (mesma categoria da prova de vida reprovada), barra na hora e mostra o texto.
//
// `legitimuzResult` (opcional) deixa passar um resultado já buscado antes (ex.:
// fallback de CPF quando a NomadPay falha tecnicamente) — evita consultar a
// Legitimuz de novo pro mesmo CPF na mesma requisição. Devolve o resultado bruto
// da Legitimuz de volta — quem chama precisa persistir/expor esse dado, não é só
// um efeito colateral da checagem.
export async function evaluateCpfCompliance(cpfDigits, { legitimuzResult: preFetched = null } = {}) {
  let legitimuzResult = preFetched;

  if (!legitimuzResult && process.env.LEGITIMUZ_API_KEY) {
    try {
      legitimuzResult = await checkCpfLegitimuz(cpfDigits);
    } catch (error) {
      console.error('Falha ao consultar Legitimuz para checagem de compliance:', error.message);
    }
  }

  const found = legitimuzResult?.found === true;
  const deceased = found && legitimuzResult.data?.basic_data?.is_deceased === true;
  const pep = found && legitimuzResult.data?.kyc_pep?.is_pep === true;
  const situacaoCadastral = found ? (legitimuzResult.data?.basic_data?.document_status ?? null) : null;
  const cpfIrregular =
    typeof situacaoCadastral === 'string' && situacaoCadastral.trim().toUpperCase() !== 'REGULAR';

  const blockDeceased  = process.env.BLOCK_DECEASED      !== 'false';
  const blockPep       = process.env.BLOCK_PEP            === 'true';
  const blockIrregular = process.env.BLOCK_CPF_IRREGULAR  === 'true';

  if (deceased && blockDeceased) {
    return {
      blocked: true,
      reason: 'DECEASED',
      httpStatus: 403,
      message: 'CPF pertence a um titular falecido — geração de documento bloqueada.',
      pep, deceased, cpfIrregular, situacaoCadastral, legitimuzResult,
    };
  }

  if (pep && blockPep) {
    return {
      blocked: true,
      reason: 'PEP',
      httpStatus: 403,
      message: 'CPF pertence a uma Pessoa Exposta Politicamente (PEP) — geração de documento bloqueada.',
      pep, deceased, cpfIrregular, situacaoCadastral, legitimuzResult,
    };
  }

  if (cpfIrregular && blockIrregular) {
    return {
      blocked: true,
      reason: 'CPF_IRREGULAR',
      httpStatus: 400,
      message: `CPF não está com situação cadastral regular na Receita Federal (${situacaoCadastral}) — geração de documento bloqueada.`,
      pep, deceased, cpfIrregular, situacaoCadastral, legitimuzResult,
    };
  }

  return { blocked: false, pep, deceased, cpfIrregular, situacaoCadastral, legitimuzResult };
}
