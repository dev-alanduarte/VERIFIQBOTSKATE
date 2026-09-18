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
export async function evaluateCpfCompliance(cpfDigits, nomadData) {
  const nomadPep = nomadData?.data?.pep?.is_pep === true;
  const nomadDeceased = nomadData?.data?.pessoa?.perfil_socioeconomico?.[0]?.FLAG_OBITO === '1';

  let legitimuzPep = false;
  let legitimuzDeceased = false;
  let legitimuzResult = null;

  if (process.env.LEGITIMUZ_API_KEY) {
    try {
      legitimuzResult = await checkCpfLegitimuz(cpfDigits);
      if (legitimuzResult.found) {
        legitimuzPep = legitimuzResult.data?.kyc_pep?.is_pep === true;
        legitimuzDeceased = legitimuzResult.data?.basic_data?.is_deceased === true;
      }
    } catch (error) {
      console.error('Falha ao consultar Legitimuz para checagem de compliance:', error.message);
    }
  }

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

  return { blocked: false, legitimuzResult };
}
