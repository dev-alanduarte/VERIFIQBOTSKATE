import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import XLSX from 'xlsx';
import { findCadastro, normalizeCpf, salvarPlanilha, PlanilhaValidationError } from './cadastroLocal.js';

function planilhaBuffer(nomeArquivo) {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['cpf', 'nome', 'data_nascimento', 'email', 'senha', 'senha_email', 'proxy'],
    ['00859584259', 'Pessoa Teste', '14/05/2004', '', '', '', ''],
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Cadastros');
  const ext = path.extname(nomeArquivo).slice(1) || 'xlsx';
  return XLSX.write(book, { type: 'buffer', bookType: ext === 'xls' ? 'biff8' : 'xlsx' });
}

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

test('guarda a planilha enviada sem depender do nome do arquivo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadastros-'));
  const info = salvarPlanilha(planilhaBuffer('lista final do joao (2).xlsx'), 'lista final do joao (2).xlsx', dir);
  assert.equal(info.arquivo, 'lista final do joao (2).xlsx');
  assert.equal(info.linhas, 1);
  assert.equal(fs.existsSync(path.join(dir, 'base.xlsx')), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('recusa arquivo que não é planilha', () => {
  assert.throws(
    () => salvarPlanilha(Buffer.from('nada'), 'foto.png'),
    PlanilhaValidationError,
  );
});
