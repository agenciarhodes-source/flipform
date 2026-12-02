import assert from 'node:assert/strict';
import test from 'node:test';

import { acceptedDocumentStatus, CHECK_LEGIBILITY_NOTE, isPhotoProblem, NOT_CHECKED_NOTE } from '../lib/whatsapp-ai/document-acceptance-rules';

test('leitura que falhou não vira "ilegível": o documento fica recebido', () => {
  assert.deepEqual(acceptedDocumentStatus(null, false), { status: 'received', note: NOT_CHECKED_NOTE });
});

test('foto pouco legível é aceita, com aviso só para a equipe', () => {
  assert.deepEqual(acceptedDocumentStatus({ legible: false, problem: 'imagem desfocada' }, true), { status: 'received', note: CHECK_LEGIBILITY_NOTE });
});

test('problema que é só de foto não faz pedir de novo', () => {
  const result = acceptedDocumentStatus({ legible: true, problem: 'A imagem está inclinada e um pouco desfocada.' }, true);
  assert.equal(result.status, 'received');
  assert.match(result.note || '', /Conferir no PDF final/);
});

test('problema de conteúdo continua como problema', () => {
  assert.deepEqual(acceptedDocumentStatus({ legible: true, problem: 'Documento vencido.' }, true), { status: 'problem', note: 'Documento vencido.' });
  assert.equal(isPhotoProblem('Declaração fora da regra do item.'), false);
});

test('arquivo fora da lista é aceito como extra', () => {
  assert.equal(acceptedDocumentStatus({ legible: false, problem: 'RG de criança' }, false).status, 'unrecognized');
  assert.deepEqual(acceptedDocumentStatus({ legible: true, problem: null }, true), { status: 'received', note: null });
});
