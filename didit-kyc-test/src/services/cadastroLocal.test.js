import test from 'node:test';
import assert from 'node:assert/strict';
import { findCadastro, normalizeCpf } from './cadastroLocal.js';

test('acha CPF com zero à esquerda comido pela planilha', () => {
  const matrix = [
    ['CPF', 'Nome', 'Nascimento'],
    ['2049246692', 'Pessoa Teste', '13/05/2004'],
  ];
  const data = findCadastro(matrix, '02049246692');
  assert.equal(data.cpf, '02049246692');
  assert.equal(data.nome, 'Pessoa Teste');
  assert.equal(data.nascimento, '13/05/2004');
});

test('aceita as três colunas sem cabeçalho, como o txt', () => {
  const matrix = [['00859584259', 'Outra Pessoa', '14/05/2004']];
  const data = findCadastro(matrix, '859584259');
  assert.equal(normalizeCpf('859584259'), '00859584259');
  assert.equal(data.nome, 'Outra Pessoa');
});

test('lê o cabeçalho do modelo: cpf, nome, data_nascimento', () => {
  const matrix = [
    ['cpf', 'nome', 'data_nascimento', 'email', 'senha', 'senha_email', 'proxy'],
    ['00859584259', 'Pessoa Teste', '14/05/2004', '', '', '', ''],
  ];
  const data = findCadastro(matrix, '00859584259');
  assert.equal(data.nome, 'Pessoa Teste');
  assert.equal(data.nascimento, '14/05/2004');
  assert.equal(data.cpf, '00859584259');
});

test('converte data ISO e ignora linha vazia', () => {
  const matrix = [
    ['cpf', 'nome', 'data de nascimento'],
    ['', '', ''],
    ['12345678901', 'Alguem', '2004-10-01'],
  ];
  assert.equal(findCadastro(matrix, '123.456.789-01').nascimento, '01/10/2004');
});
