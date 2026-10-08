// Ficha cadastral pronta pra abertura de conta, montada a partir do que as duas
// consultas (NomadPay + Legitimuz) já trouxeram e do documento que foi gerado.
// Todo campo sai preenchido: quando nenhuma das fontes tem o dado, ele é
// gerado aqui — e `fornecedorDeclarou` diz, campo a campo, o que veio de
// fornecedor (true) e o que foi gerado/derivado por nós (false), pra quem
// consome poder marcar a proveniência sem adivinhar.

const UF_INFO = {
  AC: { ddd: '68', capital: 'RIO BRANCO', cep: '69900000' },
  AL: { ddd: '82', capital: 'MACEIO', cep: '57020000' },
  AM: { ddd: '92', capital: 'MANAUS', cep: '69005000' },
  AP: { ddd: '96', capital: 'MACAPA', cep: '68900000' },
  BA: { ddd: '71', capital: 'SALVADOR', cep: '40020000' },
  CE: { ddd: '85', capital: 'FORTALEZA', cep: '60025000' },
  DF: { ddd: '61', capital: 'BRASILIA', cep: '70040010' },
  ES: { ddd: '27', capital: 'VITORIA', cep: '29010000' },
  GO: { ddd: '62', capital: 'GOIANIA', cep: '74015000' },
  MA: { ddd: '98', capital: 'SAO LUIS', cep: '65010000' },
  MG: { ddd: '31', capital: 'BELO HORIZONTE', cep: '30110000' },
  MS: { ddd: '67', capital: 'CAMPO GRANDE', cep: '79002000' },
  MT: { ddd: '65', capital: 'CUIABA', cep: '78005000' },
  PA: { ddd: '91', capital: 'BELEM', cep: '66010000' },
  PB: { ddd: '83', capital: 'JOAO PESSOA', cep: '58010000' },
  PE: { ddd: '81', capital: 'RECIFE', cep: '50010000' },
  PI: { ddd: '86', capital: 'TERESINA', cep: '64000000' },
  PR: { ddd: '41', capital: 'CURITIBA', cep: '80010000' },
  RJ: { ddd: '21', capital: 'RIO DE JANEIRO', cep: '20010000' },
  RN: { ddd: '84', capital: 'NATAL', cep: '59010000' },
  RO: { ddd: '69', capital: 'PORTO VELHO', cep: '76801000' },
  RR: { ddd: '95', capital: 'BOA VISTA', cep: '69301000' },
  RS: { ddd: '51', capital: 'PORTO ALEGRE', cep: '90010000' },
  SC: { ddd: '48', capital: 'FLORIANOPOLIS', cep: '88010000' },
  SE: { ddd: '79', capital: 'ARACAJU', cep: '49010000' },
  SP: { ddd: '11', capital: 'SAO PAULO', cep: '01001000' },
  TO: { ddd: '63', capital: 'PALMAS', cep: '77001000' },
};

// Abreviações de tipo de logradouro que a NomadPay devolve em LOGR_TIPO.
const TIPO_LOGRADOURO = {
  R: 'RUA', RUA: 'RUA', AV: 'AVENIDA', AVE: 'AVENIDA', AVENIDA: 'AVENIDA',
  AL: 'ALAMEDA', TV: 'TRAVESSA', TRV: 'TRAVESSA', PC: 'PRACA', PCA: 'PRACA',
  PRC: 'PRACA', EST: 'ESTRADA', ETR: 'ESTRADA', ROD: 'RODOVIA', LG: 'LARGO',
  LGO: 'LARGO', VL: 'VILA', BC: 'BECO', JD: 'JARDIM', PQ: 'PARQUE', Q: 'QUADRA',
  QD: 'QUADRA', SQ: 'SUPER QUADRA', CJ: 'CONJUNTO', LOT: 'LOTEAMENTO',
  RES: 'RESIDENCIAL', SIT: 'SITIO', CH: 'CHACARA', FAZ: 'FAZENDA', VIA: 'VIA',
  ACS: 'ACESSO', RET: 'RETA', LAD: 'LADEIRA', VD: 'VIADUTO',
};

const NOMES_RUA = [
  'DAS FLORES', 'SAO JOSE', 'SANTA RITA', 'DAS PALMEIRAS', 'SETE DE SETEMBRO',
  'QUINZE DE NOVEMBRO', 'DOM PEDRO II', 'TIRADENTES', 'SAO JOAO', 'DAS ACACIAS',
  'PROJETADA', 'MARECHAL DEODORO', 'BARAO DO RIO BRANCO', 'SANTA LUZIA',
];

const NOMES_FEMININOS = [
  'MARIA', 'ANA', 'FRANCISCA', 'ANTONIA', 'ADRIANA', 'JULIANA', 'MARCIA',
  'FERNANDA', 'PATRICIA', 'ALINE', 'SANDRA', 'CLAUDIA', 'LUCIA', 'ROSANGELA',
  'APARECIDA', 'TEREZINHA', 'JOSEFA', 'RAIMUNDA', 'VERA', 'ELIANE',
];

const SOBRENOMES = [
  'SILVA', 'SANTOS', 'OLIVEIRA', 'SOUZA', 'PEREIRA', 'LIMA', 'FERREIRA',
  'COSTA', 'RODRIGUES', 'ALMEIDA', 'NASCIMENTO', 'ARAUJO', 'CARVALHO', 'GOMES',
];

// Mesmo critério de db.js: "SEM RESULTADO" / "SEM INFORMAÇÃO" (e variações
// mal codificadas) contam como vazio.
function temValor(valor) {
  if (valor === null || valor === undefined) return false;
  const s = String(valor).trim();
  return s.length > 0 && !/^sem\s/i.test(s) && s.toUpperCase() !== 'N/A';
}

function texto(valor) {
  return temValor(valor) ? String(valor).trim() : null;
}

function semAcento(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function sortear(lista) {
  return lista[Math.floor(Math.random() * lista.length)];
}

function digitos(n) {
  let s = '';
  for (let i = 0; i < n; i += 1) s += String(Math.floor(Math.random() * 10));
  return s;
}

// "11/09/1992" → "1992-09-11". Aceita ISO já pronto ("1992-09-11" ou com hora).
function paraIso(data) {
  const s = texto(data);
  if (!s) return null;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return null;
}

function dataAleatoriaIso(anoIni, anoFim) {
  const ano = anoIni + Math.floor(Math.random() * (anoFim - anoIni + 1));
  const mes = String(1 + Math.floor(Math.random() * 12)).padStart(2, '0');
  const dia = String(1 + Math.floor(Math.random() * 28)).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

function ufValida(uf) {
  const s = texto(uf);
  if (!s) return null;
  const up = semAcento(s).toUpperCase();
  return UF_INFO[up] ? up : null;
}

function resolveSexo(dados, endereco, basic) {
  const bruto = texto(dados.SEXO) || texto(endereco?.SEXO) || texto(basic.gender);
  if (bruto) {
    const s = bruto.toUpperCase();
    if (s.startsWith('M')) return { valor: 'MALE', declarado: true };
    if (s.startsWith('F')) return { valor: 'FEMALE', declarado: true };
  }
  return { valor: Math.random() < 0.5 ? 'MALE' : 'FEMALE', declarado: false };
}

function resolveEstadoCivil(dados, pessoa) {
  const bruto = texto(dados.ESTCIV) || texto(dados.ESTADO_CIVIL);
  if (bruto) {
    const s = semAcento(bruto).toUpperCase();
    if (/SOLT/.test(s)) return { valor: 'SOLTEIRO', declarado: true };
    if (/CASAD/.test(s)) return { valor: 'CASADO', declarado: true };
    if (/DIVORC|SEPAR/.test(s)) return { valor: 'DIVORCIADO', declarado: true };
    if (/VIUV/.test(s)) return { valor: 'VIUVO', declarado: true };
    if (/UNIAO/.test(s)) return { valor: 'UNIAO_ESTAVEL', declarado: true };
  }
  // Cônjuge na base é o único indício real que sobra; sem ele, sorteia com
  // peso pra solteiro (o perfil mais comum na abertura).
  if (Array.isArray(pessoa.conjuge) && pessoa.conjuge.length > 0) {
    return { valor: 'CASADO', declarado: true };
  }
  const r = Math.random();
  return { valor: r < 0.6 ? 'SOLTEIRO' : r < 0.9 ? 'CASADO' : 'DIVORCIADO', declarado: false };
}

function resolveNacionalidade(dados, cnh, basic) {
  const bruto = texto(dados.NACIONALID) || texto(cnh.NACIONALIDADE)
    || texto(basic.nationality) || texto(basic.country);
  if (bruto) {
    const s = semAcento(bruto).toUpperCase();
    if (/BRAS|BRAZ|^BR$/.test(s)) return { valor: 'BR', declarado: true };
    if (/PORTUG|^PT$/.test(s)) return { valor: 'PT', declarado: true };
    if (/ARGENT|^AR$/.test(s)) return { valor: 'AR', declarado: true };
    if (/ITAL|^IT$/.test(s)) return { valor: 'IT', declarado: true };
    if (/ESPANH|^ES$/.test(s)) return { valor: 'ES', declarado: true };
    if (/JAPON|^JP$/.test(s)) return { valor: 'JP', declarado: true };
    if (/^[A-Z]{2}$/.test(s)) return { valor: s, declarado: true };
  }
  return { valor: 'BR', declarado: false };
}

function gerarNomeMae(nomeCompleto) {
  const partes = semAcento(nomeCompleto || '').toUpperCase().split(/\s+/).filter(Boolean);
  const sobrenome = partes.length >= 2 ? partes[partes.length - 1] : sortear(SOBRENOMES);
  const primeiro = sortear(NOMES_FEMININOS);
  const meio = sortear(SOBRENOMES.filter((s) => s !== sobrenome));
  return `${primeiro} ${meio} ${sobrenome}`;
}

// Celular válido: 11 dígitos, DDD + 9 + 8 dígitos. A NomadPay mistura fixos e
// celulares em `telefones`; a Legitimuz tem um em `income_data.phone`.
function celularValido(valor) {
  const d = String(valor || '').replace(/\D/g, '');
  if (d.length === 11 && d[2] === '9') return d;
  if (d.length === 13 && d.startsWith('55') && d[4] === '9') return d.slice(2);
  return null;
}

function resolveCelular(pessoa, income, uf) {
  const candidatos = [];
  const tel = pessoa.telefones || {};
  for (const t of tel.ultimo || []) candidatos.push(t.TELEFONE);
  for (const t of tel.historico || []) candidatos.push(t.DDD && t.TELEFONE ? `${t.DDD}${t.TELEFONE}` : t.TELEFONE);
  candidatos.push(income.phone);
  for (const c of candidatos) {
    const ok = celularValido(c);
    if (ok) return { valor: ok, declarado: true };
  }
  const ddd = (UF_INFO[uf] || UF_INFO.SP).ddd;
  return { valor: `${ddd}9${digitos(8)}`, declarado: false };
}

function montarLogradouro(endereco) {
  const nome = texto(endereco?.LOGR_NOME);
  if (!nome) return null;
  const tipoBruto = texto(endereco?.LOGR_TIPO);
  const tipo = tipoBruto ? (TIPO_LOGRADOURO[semAcento(tipoBruto).toUpperCase()] || tipoBruto.toUpperCase()) : null;
  const nomeUp = semAcento(nome).toUpperCase();
  if (!tipo || nomeUp.startsWith(`${tipo} `)) return nomeUp;
  return `${tipo} ${nomeUp}`;
}

function resolveEndereco(endereco, income, ufFallback) {
  const declarado = {};
  const out = {};

  const ufNomad = ufValida(endereco?.UF);
  const ufLegit = ufValida(income.address_uf);
  out.uf = ufNomad || ufLegit || ufFallback || 'SP';
  declarado.uf = Boolean(ufNomad || ufLegit);
  const info = UF_INFO[out.uf] || UF_INFO.SP;

  const cepNomad = texto(endereco?.CEP)?.replace(/\D/g, '');
  const cepLegit = texto(income.address_cep)?.replace(/\D/g, '');
  const cep = [cepNomad, cepLegit].find((c) => c && c.length === 8);
  out.cep = cep || info.cep;
  declarado.cep = Boolean(cep);

  const logrNomad = montarLogradouro(endereco);
  const logrLegit = texto(income.address) ? semAcento(income.address).toUpperCase() : null;
  out.logradouro = logrNomad || logrLegit || `RUA ${sortear(NOMES_RUA)}`;
  declarado.logradouro = Boolean(logrNomad || logrLegit);

  const numNomad = texto(endereco?.LOGR_NUMERO);
  const numLegit = texto(income.address_number);
  out.numero = numNomad || numLegit || String(1 + Math.floor(Math.random() * 999));
  declarado.numero = Boolean(numNomad || numLegit);

  const compl = texto(endereco?.LOGR_COMPLEMENTO);
  out.complemento = compl ? semAcento(compl).toUpperCase() : 'S/C';
  declarado.complemento = Boolean(compl);

  const bairroNomad = texto(endereco?.BAIRRO);
  const bairroLegit = texto(income.address_neighborhood);
  out.bairro = semAcento(bairroNomad || bairroLegit || 'CENTRO').toUpperCase();
  declarado.bairro = Boolean(bairroNomad || bairroLegit);

  const cidNomad = texto(endereco?.CIDADE);
  const cidLegit = texto(income.address_city);
  out.cidade = semAcento(cidNomad || cidLegit || info.capital).toUpperCase();
  declarado.cidade = Boolean(cidNomad || cidLegit);

  return { out, declarado };
}

function numero(valor) {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  const s = String(valor).trim();
  if (!temValor(s)) return null;
  // "1801,4905598563405" (vírgula decimal) e "1801.49" (ponto) aparecem os dois.
  const normalizado = s.includes(',') && !s.includes('.') ? s.replace(',', '.') : s.replace(/,/g, '');
  const n = Number(normalizado);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function resolveRenda(dados, pessoa, income) {
  const candidatos = [
    dados.RENDA,
    pessoa.perfil_socioeconomico?.[0]?.RENDA_PRESUMIDA,
    pessoa.poder_aquisitivo?.[0]?.RENDA_PODER_AQUISITIVO,
    income.renda,
  ];
  for (const c of candidatos) {
    const n = numero(c);
    if (n) return { valor: Math.round(n * 100) / 100, declarado: true };
  }
  return { valor: Math.round((1500 + Math.random() * 3000) * 100) / 100, declarado: false };
}

// `opts`:
//   nomad / legitimuz  — mesmas entradas de consultaCompleta (podem ser null).
//   identidadeGerada   — {numero, orgao, uf, emissao, naturalidade} do documento
//                        desenhado (ver buildDocumentData), ou null.
//   email              — e-mail já escolhido pelo bundle (real ou gerado).
//   emailReal          — true quando `email` veio de fornecedor.
export function buildFichaCadastral(cpfDigits, opts = {}) {
  const pessoa = opts.nomad?.data?.data?.pessoa || {};
  const dados = pessoa.dados || {};
  const endereco = Array.isArray(pessoa.enderecos) ? pessoa.enderecos[0] : null;
  const cnh = Array.isArray(pessoa.cnh) && pessoa.cnh[0] ? pessoa.cnh[0] : {};
  const legit = opts.legitimuz?.data || {};
  const basic = legit.basic_data || {};
  const income = legit.income_data || {};
  const identidade = opts.identidadeGerada || null;

  const declarou = {};

  const nomeBruto = texto(dados.NOME) || texto(endereco?.NOME) || texto(basic.name);
  const nomeCompleto = nomeBruto ? semAcento(nomeBruto).toUpperCase() : 'NOME NAO ENCONTRADO';
  declarou.nomeCompleto = Boolean(nomeBruto);

  const nascimento = paraIso(dados.NASC) || paraIso(endereco?.NASCIMENTO) || paraIso(basic.birthdate);
  declarou.nascimento = Boolean(nascimento);

  const maeBruta = texto(dados.NOME_MAE) || texto(basic.name_mother);
  const nomeMae = maeBruta ? semAcento(maeBruta).toUpperCase() : gerarNomeMae(nomeCompleto);
  declarou.nomeMae = Boolean(maeBruta);

  const sexo = resolveSexo(dados, endereco, basic);
  declarou.sexo = sexo.declarado;

  const estadoCivil = resolveEstadoCivil(dados, pessoa);
  declarou.estadoCivil = estadoCivil.declarado;

  const nacionalidade = resolveNacionalidade(dados, cnh, basic);
  declarou.nacionalidade = nacionalidade.declarado;

  const end = resolveEndereco(endereco, income, ufValida(basic.cpf_uf) || ufValida(cnh.SIGLA_UF));
  Object.assign(declarou, {
    cep: end.declarado.cep, logradouro: end.declarado.logradouro, numero: end.declarado.numero,
    complemento: end.declarado.complemento, bairro: end.declarado.bairro,
    cidade: end.declarado.cidade, uf: end.declarado.uf,
  });

  // Naturalidade: mesma regra do resto do sistema (cidade/UF do endereço onde
  // mora), por isso é derivada, nunca "declarada".
  const naturalidadeCidade = identidade?.naturalidade
    ? semAcento(identidade.naturalidade).toUpperCase()
    : end.out.cidade;
  const naturalidadeUF = end.out.uf;
  declarou.naturalidadeCidade = false;
  declarou.naturalidadeUF = false;

  const email = opts.email || null;
  declarou.email = Boolean(opts.email && opts.emailReal);

  const celular = resolveCelular(pessoa, income, end.out.uf);
  declarou.celular = celular.declarado;

  // Documento: é sempre o RG impresso no documento gerado — numa CNH, a linha
  // "doc. identidade / órgão emissor / UF". Procedência CPF quando o número é o
  // da base (NomadPay); KYC quando foi sorteado na hora de desenhar.
  const rgBase = texto(dados.RG)?.replace(/\D/g, '') || null;
  const docNumero = identidade?.numero ? String(identidade.numero) : rgBase;
  const docReal = Boolean(docNumero && rgBase && docNumero.replace(/\D/g, '') === rgBase);
  const documentoNumero = docNumero || `${digitos(8)}`;
  const documentoOrgao = texto(identidade?.orgao) || texto(dados.ORGAO_EMISSOR) || 'SSP';
  const documentoUF = ufValida(identidade?.uf) || ufValida(dados.UF_EMISSAO) || end.out.uf;
  const documentoEmissao = texto(identidade?.emissao) || (() => {
    const [a, m, d] = dataAleatoriaIso(2015, 2023).split('-');
    return `${d}/${m}/${a}`;
  })();
  declarou.documentoTipo = true;
  declarou.documentoNumero = docReal;
  declarou.documentoOrgao = Boolean(texto(dados.ORGAO_EMISSOR)) && docReal;
  declarou.documentoUF = Boolean(ufValida(dados.UF_EMISSAO)) && docReal;
  declarou.documentoEmissao = false; // a base não traz data de emissão do RG
  declarou.documentoProcedencia = true;

  const renda = resolveRenda(dados, pessoa, income);
  declarou.rendaMensal = renda.declarado;

  return {
    cpf: cpfDigits,
    nomeCompleto,
    nascimento: nascimento || dataAleatoriaIso(1970, 2000),
    nomeMae,
    sexo: sexo.valor,
    estadoCivil: estadoCivil.valor,
    nacionalidade: nacionalidade.valor,
    naturalidadeCidade,
    naturalidadeUF,
    email,
    celular: celular.valor,
    documentoTipo: 'RG',
    documentoNumero,
    documentoOrgao,
    documentoUF,
    documentoEmissao,
    documentoProcedencia: docReal ? 'CPF' : 'KYC',
    cep: end.out.cep,
    logradouro: end.out.logradouro,
    numero: end.out.numero,
    complemento: end.out.complemento,
    bairro: end.out.bairro,
    cidade: end.out.cidade,
    uf: end.out.uf,
    rendaMensal: renda.valor,
    fornecedorDeclarou: declarou,
  };
}
