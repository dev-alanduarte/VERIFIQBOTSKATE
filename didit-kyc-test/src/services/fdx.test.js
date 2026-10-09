import test from 'node:test';
import assert from 'node:assert/strict';
import { mapFdxToNomadShape } from './fdx.js';

test('mapeia dados FDX em maiúsculo pro formato Nomad', () => {
  const mapped = mapFdxToNomadShape('47812834204', {
    dados: { NOME: 'ANA TESTE', NOME_MAE: 'MARIA TESTE', NASC: '01/02/1990', CPF: '47812834204' },
  });
  assert.equal(mapped.data.pessoa.dados.NOME, 'ANA TESTE');
  assert.equal(mapped.data.pessoa.dados.NOME_MAE, 'MARIA TESTE');
  assert.equal(mapped.fromFdxFallback, true);
});

test('sem nome devolve null', () => {
  assert.equal(mapFdxToNomadShape('47812834204', { success: false, message: 'timeout' }), null);
});
