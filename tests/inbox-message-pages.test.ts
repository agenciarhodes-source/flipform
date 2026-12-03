import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareMessages, mergeMessagePages, oldestMessageId, splitMessagePage, INBOX_MESSAGES_PAGE_SIZE } from '../lib/inbox/message-pages';

const at = (n: number) => new Date(Date.UTC(2026, 10, 1, 0, 0, n)).toISOString();
const message = (id: string, created: number, provider: number | null = null, status = 'received') =>
  ({ id, createdAt: at(created), providerTimestamp: provider === null ? null : at(provider), status, text: id });

test('merges pages without duplicated IDs, incoming status/text/media wins', () => {
  const old = message('b', 2);
  const newer = { ...old, status: 'read', text: 'corrected', metadata: { media: 'updated' } };
  const merged = mergeMessagePages([old, message('c', 3)], [message('a', 1), newer]);
  assert.deepEqual(merged.map(m => m.id), ['a', 'b', 'c']);
  assert.deepEqual(merged[1], newer);
});

test('effective timestamp, then createdAt, then ASCII ID order', () => {
  const items = [message('z', 7, 2), message('b', 4, 2), message('a', 4, 2), message('x', 1), message('c', 2)];
  assert.deepEqual(items.sort(compareMessages).map(m => m.id), ['x', 'c', 'a', 'b', 'z']);
  assert.equal(oldestMessageId([message('z', 7, 2), message('x', 1)]), 'x');
  assert.equal(oldestMessageId([]), null);
});

test('page sentinel: 0, 199, 200, 201 and 450 rows', () => {
  assert.equal(INBOX_MESSAGES_PAGE_SIZE, 200);
  for (const count of [0, 199, 200, 201, 450]) {
    const rows = Array.from({ length: count }, (_, i) => i);
    const { page, hasMore } = splitMessagePage(rows);
    assert.equal(page.length, Math.min(count, 200));
    assert.equal(hasMore, count > 200);
  }
});

test('450 messages across three pages remain visible after a silent refresh', () => {
  const rows = Array.from({ length: 450 }, (_, i) => message(String(i).padStart(4, '0'), i)).reverse();
  const first = splitMessagePage(rows.slice(0, 201));
  const second = splitMessagePage(rows.slice(200, 401));
  const last = splitMessagePage(rows.slice(400));
  let history = mergeMessagePages([], first.page);
  history = mergeMessagePages(history, second.page);
  history = mergeMessagePages(history, last.page);
  assert.equal(first.hasMore, true);
  assert.equal(second.hasMore, true);
  assert.equal(last.hasMore, false);
  const incoming = [message('0450', 450), { ...rows[0], status: 'read' }];
  history = mergeMessagePages(history, incoming);
  assert.equal(history.length, 451);
  assert.equal(oldestMessageId(history), '0000');
  assert.equal(history[449].status, 'read');
  assert.equal(history[450].id, '0450');
});
