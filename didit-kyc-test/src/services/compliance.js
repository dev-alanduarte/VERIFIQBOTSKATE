import { checkCpfLegitimuz } from './legitimuz.js';

// Avalia PEP, óbito e situação cadastral (Receita Federal) pro CPF — usa
// EXCLUSIVAMENTE a Legitimuz como fonte pra isso. A NomadPay já teve casos de
// dizer que o titular está vivo/regular pra um CPF que a Legitimuz já registra
// como falecido/irregular — não dá pra confiar nela pra esse tipo de sinal, só a
// Legitimuz "bate o martelo" aqui.
//
// NUNCA bloqueia a geração do documento: só informa os três sinais (`pep`,
// `deceased`, `cpfIrregular`/`situacaoCadastral`) pra quem chama decidir o que
// fazer com isso na resposta final.
//
// A consulta à Legitimuz é best-effort: se falhar, não estiver configurada
// (`LEGITIMUZ_API_KEY`), ou não encontrar o CPF, os três sinais voltam `false`/
// `null` (não dá pra confirmar, não é o mesmo que "está tudo bem").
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
  const pep = found && legitimuzResult.data?.kyc_pep?.is_pep === true;
  const deceased = found && legitimuzResult.data?.basic_data?.is_deceased === true;
  const situacaoCadastral = found ? (legitimuzResult.data?.basic_data?.document_status ?? null) : null;
  const cpfIrregular =
    typeof situacaoCadastral === 'string' && situacaoCadastral.trim().toUpperCase() !== 'REGULAR';

  return {
    blocked: false,
    pep,
    deceased,
    cpfIrregular,
    situacaoCadastral,
    legitimuzResult,
  };
}
