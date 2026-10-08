import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFichaCadastral } from './fichaCadastral.js';

const CAMPOS = [
  'cpf', 'nomeCompleto', 'nascimento', 'nomeMae', 'sexo', 'estadoCivil', 'nacionalidade',
  'naturalidadeCidade', 'naturalidadeUF', 'email', 'celular', 'documentoTipo', 'documentoNumero',
  'documentoOrgao', 'documentoUF', 'documentoEmissao', 'documentoProcedencia', 'cep', 'logradouro',
  'numero', 'complemento', 'bairro', 'cidade', 'uf', 'rendaMensal', 'fornecedorDeclarou',
];

const nomadCompleto = {
  data: { data: { pessoa: {
    dados: {
      RG: '364452808', CPF: '40061066885', NASC: '11/09/1992', NOME: 'WALLACE CESAR MARQUES ROSA',
      SEXO: 'M', RENDA: '1801.49', ESTCIV: 'SEM RESULTADO', NOME_MAE: 'CLEONICE MARQUES DA SILVA',
      NACIONALID: 'SEM RESULTADO', UF_EMISSAO: 'SEM RESULTADO', ORGAO_EMISSOR: 'SSP',
    },
    enderecos: [{
      UF: 'SP', CEP: '08071050', BAIRRO: 'JD NAIR', CIDADE: 'SAO PAULO', LOGR_NOME: 'PAPIRO DO EGITO',
      LOGR_TIPO: 'R', LOGR_NUMERO: '109', LOGR_COMPLEMENTO: 'SEM RESULTADO',
    }],
    telefones: { ultimo: [{ TELEFONE: '11943897727' }], historico: [{ DDD: '11', TELEFONE: '20325791' }] },
    cnh: [{ SIGLA_UF: 'SP', NUMERO_CNH: '05748356935', NACIONALIDADE: 'BRASILEIRO' }],
    conjuge: [],
  } } },
};

const identidade = { numero: '364452808', orgao: 'SSP', uf: 'SP', emissao: '28/05/2021', naturalidade: 'SAO PAULO' };

test('ficha completa com dados reais marca proveniência de fornecedor', () => {
  const f = buildFichaCadastral('40061066885', {
    nomad: nomadCompleto, legitimuz: null, identidadeGerada: identidade,
    email: 'wallacecesarmarques@bol.com', emailReal: true,
  });
  for (const c of CAMPOS) assert.ok(f[c] !== null && f[c] !== undefined && f[c] !== '', `campo vazio: ${c}`);
  assert.equal(f.nomeCompleto, 'WALLACE CESAR MARQUES ROSA');
  assert.equal(f.nascimento, '1992-09-11');
  assert.equal(f.sexo, 'MALE');
  assert.equal(f.nacionalidade, 'BR');
  assert.equal(f.celular, '11943897727');
  assert.equal(f.logradouro, 'RUA PAPIRO DO EGITO');
  assert.equal(f.complemento, 'S/C');
  assert.equal(f.rendaMensal, 1801.49);
  assert.equal(f.documentoTipo, 'RG');
  assert.equal(f.documentoNumero, '364452808');
  assert.equal(f.documentoProcedencia, 'CPF');
  assert.equal(f.fornecedorDeclarou.nomeCompleto, true);
  assert.equal(f.fornecedorDeclarou.celular, true);
  assert.equal(f.fornecedorDeclarou.email, true);
  assert.equal(f.fornecedorDeclarou.documentoNumero, true);
  // ESTCIV "SEM RESULTADO" → gerado
  assert.equal(f.fornecedorDeclarou.estadoCivil, false);
  assert.ok(['SOLTEIRO', 'CASADO', 'DIVORCIADO'].includes(f.estadoCivil));
});

test('sem nenhuma consulta, gera todos os campos e marca tudo como não declarado', () => {
  const f = buildFichaCadastral('00000000000', { nomad: null, legitimuz: null, identidadeGerada: null, email: null });
  for (const c of CAMPOS) {
    if (c === 'email') continue; // e-mail vem do bundle; aqui não foi passado
    assert.ok(f[c] !== null && f[c] !== undefined && f[c] !== '', `campo vazio: ${c}`);
  }
  assert.match(f.nascimento, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(f.celular, /^\d{2}9\d{8}$/);
  assert.match(f.cep, /^\d{8}$/);
  assert.match(f.documentoEmissao, /^\d{2}\/\d{2}\/\d{4}$/);
  assert.equal(f.documentoProcedencia, 'KYC');
  assert.equal(f.nacionalidade, 'BR');
  assert.ok(f.rendaMensal >= 1500 && f.rendaMensal <= 4500);
  for (const [campo, v] of Object.entries(f.fornecedorDeclarou)) {
    if (['documentoTipo', 'documentoProcedencia'].includes(campo)) continue;
    assert.equal(v, false, `${campo} deveria ser gerado`);
  }
});

test('RG sorteado no documento vira procedência KYC; endereço cai pra Legitimuz', () => {
  const legitimuz = { data: {
    basic_data: { name: 'ANA TESTE', birthdate: '1990-01-05', gender: 'female', name_mother: 'MARIA TESTE', nationality: 'BRASILEIRA', cpf_uf: 'MG' },
    income_data: { phone: '31987654321', address: 'RUA A', address_number: '10', address_cep: '30110000', address_city: 'BELO HORIZONTE', address_uf: 'MG', renda: 2342 },
  } };
  const f = buildFichaCadastral('11111111111', {
    nomad: { data: { data: { pessoa: { dados: { RG: 'SEM RESULTADO' } } } } },
    legitimuz, identidadeGerada: { numero: '12345678', orgao: 'SSP', uf: 'MG', emissao: '01/02/2020', naturalidade: 'BELO HORIZONTE' },
    email: 'ana.teste1234@gmail.com', emailReal: false,
  });
  assert.equal(f.nomeCompleto, 'ANA TESTE');
  assert.equal(f.sexo, 'FEMALE');
  assert.equal(f.nascimento, '1990-01-05');
  assert.equal(f.documentoNumero, '12345678');
  assert.equal(f.documentoProcedencia, 'KYC');
  assert.equal(f.fornecedorDeclarou.documentoNumero, false);
  assert.equal(f.celular, '31987654321');
  assert.equal(f.cidade, 'BELO HORIZONTE');
  assert.equal(f.uf, 'MG');
  assert.equal(f.bairro, 'CENTRO');
  assert.equal(f.rendaMensal, 2342);
  assert.equal(f.fornecedorDeclarou.email, false);
});
