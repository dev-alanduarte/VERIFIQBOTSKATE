import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTd1Mrz, mrzCheckDigit, mrzText, splitNome } from './cin.js';

test('dígito verificador bate com os exemplos do ICAO 9303', () => {
  assert.equal(mrzCheckDigit('D23145890'), '7');
  assert.equal(mrzCheckDigit('740812'), '2');
  assert.equal(mrzCheckDigit('120415'), '9');
});

test('TD1 reproduz o exemplo oficial do ICAO (Anna Maria Eriksson)', () => {
  const lines = buildTd1Mrz({
    docCode: 'I<', issuer: 'UTO', nationality: 'UTO',
    docNumber: 'D23145890', birth: '12/08/1974', expiry: '15/04/2012',
    sex: 'F', surname: 'ERIKSSON', givenNames: 'ANNA MARIA',
  });
  assert.deepEqual(lines, [
    'I<UTOD231458907<<<<<<<<<<<<<<<',
    '7408122F1204159UTO<<<<<<<<<<<6',
    'ERIKSSON<<ANNA<MARIA<<<<<<<<<<',
  ]);
});

test('CPF de 11 dígitos usa a regra ICAO de número longo e mantém 30 colunas', () => {
  const lines = buildTd1Mrz({
    docNumber: '02109500646', birth: '20/05/2004', expiry: '14/03/2034',
    sex: 'M', surname: 'PAIXAO', givenNames: 'JOAO PAULO GONCALVES',
  });
  assert.equal(lines[0], 'IDBRA021095006<461<<<<<<<<<<<<');
  assert.equal(lines[2], 'PAIXAO<<JOAO<PAULO<GONCALVES<<');
  lines.forEach((line) => assert.equal(line.length, 30));
  assert.match(lines[1], /^0405203M3403141BRA<{11}\d$/);
});

test('mrzText remove acentos e troca separadores por filler', () => {
  assert.equal(mrzText('GONÇALVES PAIXÃO'), 'GONCALVES<PAIXAO');
  assert.equal(mrzText(' Ana-Lúcia  D\'Ávila '), 'ANA<LUCIA<D<AVILA');
});

test('splitNome arrasta partículas pro sobrenome', () => {
  assert.deepEqual(splitNome('JOAO PAULO GONCALVES PAIXAO'), { prenome: 'JOAO PAULO GONCALVES', sobrenome: 'PAIXAO' });
  assert.deepEqual(splitNome('RAYLSON MAKSYHUNG DE SOUSA'), { prenome: 'RAYLSON MAKSYHUNG', sobrenome: 'DE SOUSA' });
  assert.deepEqual(splitNome('MARIA'), { prenome: 'MARIA', sobrenome: '' });
});
