import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  idadeDeNascimento, normalizarSexo, RostoValidationError, sortearCaracteristicas,
} from './rostoGenerator.js';

function dataOffsetAnos(anos, dias = 0) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  d.setFullYear(d.getFullYear() - anos);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

test('idade em anos completos (aniversário já passou ou é hoje)', () => {
  assert.equal(idadeDeNascimento(dataOffsetAnos(44, 0)), 44);
  assert.equal(idadeDeNascimento(dataOffsetAnos(44, 0).replace(
    /^(\d{2})\/(\d{2})\/(\d{4})$/,
    (_, d, m, a) => `${a}-${m}-${d}`,
  )), 44);
});

test('idade em anos completos (aniversário ainda não chegou)', () => {
  assert.equal(idadeDeNascimento(dataOffsetAnos(44, 1)), 43);
});

test('data inválida (31/02) e fora de intervalo', () => {
  assert.throws(() => idadeDeNascimento('31/02/1982'), RostoValidationError);
  assert.throws(() => idadeDeNascimento('01/01/1800'), RostoValidationError);
});

test('sexo F/M/I e aliases', () => {
  assert.equal(normalizarSexo('F'), 'mulher');
  assert.equal(normalizarSexo('feminino'), 'mulher');
  assert.equal(normalizarSexo('M'), 'homem');
  assert.equal(normalizarSexo('I'), undefined);
  assert.throws(() => normalizarSexo('X'), RostoValidationError);
});

test('campo ausente sorteia idade 20–65', () => {
  const c = sortearCaracteristicas({});
  assert.ok(c.idade >= 20 && c.idade <= 65);
  assert.ok(['homem', 'mulher'].includes(c.genero));
});
