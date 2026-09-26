import { checkCpfLegitimuz } from './legitimuz.js';

// Gate de compliance antes de gerar o documento (CNH/RG): PEP ou óbito em QUALQUER
// um dos dois fornecedores bloqueia. A NomadPay já traz `pep.is_pep` e
// `perfil_socioeconomico[].FLAG_OBITO` na mesma consulta usada pro documento (sem
// custo extra); a Legitimuz é consultada à parte (best-effort — se falhar ou não
// tiver LEGITIMUZ_API_KEY configurada, não bloqueia por isso, só não reforça o sinal).
//
// Devolve também o resultado bruto da Legitimuz (`legitimuzResult`) — quem chama
// precisa persistir/expor esse dado, não é só um efeito colateral da checagem: já
// que a chamada foi paga e feita, ela deve aparecer na consulta completa do CPF.
//
// `legitimuzResult` (opcional) deixa passar um resultado já buscado antes (ex.:
// fallback de CPF quando a NomadPay falha tecnicamente) — evita consultar a
// Legitimuz de novo pro mesmo CPF na mesma requisição.
export async function evaluateCpfCompliance(cpfDigits, nomadData, { legitimuzResult: preFetched = null } = {}) {
  const nomadPep = nomadData?.data?.pep?.is_pep === true;
  const nomadDeceased = nomadData?.data?.pessoa?.perfil_socioeconomico?.[0]?.FLAG_OBITO === '1';

  let legitimuzResult = preFetched;

  if (!legitimuzResult && process.env.LEGITIMUZ_API_KEY) {
    try {
      legitimuzResult = await checkCpfLegitimuz(cpfDigits);
    } catch (error) {
      console.error('Falha ao consultar Legitimuz para checagem de compliance:', error.message);
    }
  }

  const legitimuzPep = legitimuzResult?.found && legitimuzResult.data?.kyc_pep?.is_pep === true;
  const legitimuzDeceased = legitimuzResult?.found && legitimuzResult.data?.basic_data?.is_deceased === true;

  if (nomadDeceased || legitimuzDeceased) {
    return {
      blocked: true,
      reason: 'DECEASED',
      message: 'CPF pertence a um titular falecido — geração de documento bloqueada.',
      legitimuzResult,
    };
  }

  if (nomadPep || legitimuzPep) {
    return {
      blocked: true,
      reason: 'PEP',
      message: 'CPF pertence a uma Pessoa Exposta Politicamente (PEP) — geração de documento bloqueada.',
      legitimuzResult,
    };
  }

  // Situação cadastral na Receita Federal: a NomadPay traz o texto pronto em
  // perfil_socioeconomico[0].STATUS_RECEITA_FEDERAL ("REGULAR", "SUSPENSA",
  // "CANCELADA" etc.); a Legitimuz traz o equivalente em basic_data.document_status
  // ("Regular", "TITULAR FALECIDO" etc. — óbito já é tratado acima, não repete
  // aqui). Só "regular" nos dois passa; ausência do campo não bloqueia (fornecedor
  // pode não ter essa informação pro CPF).
  const nomadStatus = nomadData?.data?.pessoa?.perfil_socioeconomico?.[0]?.STATUS_RECEITA_FEDERAL;
  const legitimuzStatus = legitimuzResult?.found ? legitimuzResult.data?.basic_data?.document_status : undefined;
  const nomadIrregular = typeof nomadStatus === 'string' && nomadStatus.trim().toUpperCase() !== 'REGULAR';
  const legitimuzIrregular =
    typeof legitimuzStatus === 'string' && legitimuzStatus.trim().toUpperCase() !== 'REGULAR';

  if (nomadIrregular || legitimuzIrregular) {
    return {
      blocked: true,
      reason: 'CPF_IRREGULAR',
      message: `CPF não está com situação cadastral regular na Receita Federal (${nomadStatus || legitimuzStatus}) — geração de documento bloqueada.`,
      legitimuzResult,
    };
  }

  return { blocked: false, legitimuzResult };
}
