import test from 'node:test';
import assert from 'node:assert/strict';
import { tipoDocumentoGerado, cpfDoPayload } from './nomadImport.js';

test('tipo e CPF do payload: RG pela Didit Identity Card; CNH pelo tipo', () => {
  assert.equal(tipoDocumentoGerado({ tipo: 'CNH' }), 'CNH');
  assert.equal(tipoDocumentoGerado({ tipo: 'RG' }), 'RG');
  assert.equal(tipoDocumentoGerado({
    resumoCompleto: { document: { raw_response: { id_verification: { document_type: 'Identity Card' } } } },
  }), 'RG');
  assert.equal(cpfDoPayload({ vendorData: 'jose-vitor-da-costa-01348300914-2' }), '01348300914');
});
