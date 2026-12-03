import test from 'node:test';
import assert from 'node:assert/strict';
import { casesReadPath, readCaseMetadata, readCasePage, isNewerRevision, overlapCursor } from '../lib/cessao-credit/partner-read-contract';

const synthetic = {
  id: 'case-test', import_sheet_id: 'sheet-test',
  revision: 3, updated_at: '2026-12-01T12:00:00-03:00',
  source_data: { base_cents: 345000, offers: [{ cents: 241500 }, { cents: 276000 }], cpf: 'synthetic-not-retained' },
  selected_offer: 1, offer_accepted: true, payout_completed: false,
  payout_before_assignment: null, pix_key: 'synthetic-not-retained',
};
const page = { dados: { total: 101, pagina: 1, limite: 100, itens: [synthetic] } };

test('read path fixes resource and escapes sheet filter and timestamp', () => {
  const path = casesReadPath({ sheetId: 'sheet&aceite=sim', page: 2, changedSince: '2026-12-01T12:00:00-03:00' });
  const url = new URL(path, 'https://example.invalid');
  assert.equal(url.pathname, '/casos');
  assert.equal(url.searchParams.get('aba'), 'sheet&aceite=sim');
  assert.equal(url.searchParams.get('aceite'), null);
  assert.equal(url.searchParams.get('limite'), '100');
  assert.equal(url.searchParams.get('pagina'), '2');
  assert.equal(url.searchParams.get('alterado_desde'), '2026-12-01T12:00:00-03:00');
});
test('metadata keeps cents and distinguishes null and false, drops unrelated fields', () => {
  const item = readCaseMetadata(synthetic);
  assert.equal(item.baseCents, 345000);
  assert.deepEqual(item.offersCents, [241500, 276000]);
  assert.equal(item.payoutCompleted, false);
  assert.equal(item.payoutBeforeAssignment, null);
  assert.equal(item.accepted, true);
  assert.equal(JSON.stringify(item).includes('synthetic-not-retained'), false);
});
test('pagination and sheet segregation fail closed', () => {
  assert.equal(readCasePage(page, 'sheet-test', 1).hasNext, true);
  assert.throws(() => readCasePage(page, 'other-sheet', 1), /CESSAO_INVALID_CONTRACT/);
  assert.throws(() => readCasePage(page, 'sheet-test', 2), /CESSAO_INVALID_CONTRACT/);
  assert.throws(() => readCasePage({ dados: { ...page.dados, itens: [synthetic, synthetic] } }, 'sheet-test', 1), /CESSAO_INVALID_CONTRACT/);
  assert.throws(() => readCasePage({ dados: { ...page.dados, itens: [] } }, 'sheet-test', 1), /CESSAO_INVALID_CONTRACT/);
  assert.equal(readCasePage({ dados: { total: 1, pagina: 1, limite: 100, itens: [synthetic] } }, 'sheet-test', 1).hasNext, false);
});
test('malformed payloads, amounts, flags and timestamps are rejected', () => {
  assert.throws(() => readCaseMetadata({ ...synthetic, revision: -1 }), /CESSAO_INVALID_CONTRACT/);
  assert.throws(() => readCaseMetadata({ ...synthetic, selected_offer: 4 }), /CESSAO_INVALID_CONTRACT/);
  assert.throws(() => readCaseMetadata({ ...synthetic, offer_accepted: 'true' }), /CESSAO_INVALID_CONTRACT/);
  assert.throws(() => readCaseMetadata({ ...synthetic, source_data: { base_cents: 1.5, offers: [] } }), /CESSAO_INVALID_CONTRACT/);
  assert.throws(() => casesReadPath({ sheetId: 's', page: 0 }), /CESSAO_INVALID_CONTRACT/);
  assert.throws(() => casesReadPath({ sheetId: 's', page: 1, changedSince: '2026-12-01' }), /CESSAO_INVALID_CONTRACT/);
});
test('revision monotonicity and overlapped UTC cursor', () => {
  assert.equal(isNewerRevision(3, 3), false);
  assert.equal(isNewerRevision(3, 2), false);
  assert.equal(isNewerRevision(3, 4), true);
  assert.equal(overlapCursor('2026-12-01T12:00:00-03:00'), '2026-12-01T14:59:00.000Z');
});
