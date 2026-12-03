import test from 'node:test';
import assert from 'node:assert/strict';
import { scopeFromStored, type StoredScope, type ScopeIdentity } from '../lib/operation-access/stored-scope';

const identity: ScopeIdentity = { tenantId: 'tenant-a', userId: 'user-a', role: 'agent' };
const operation = { pipelineId: 'credit', whatsappConnectionId: 'credit-wa', pipeline: { isArchived: false }, whatsapp: { status: 'connected', revokedAt: null } };
const membership = { id: 'membership-a', role: 'agent', status: 'active', restriction: { grants: [{ pipelineId: 'credit' }] } };
const config = { enabled: true, operations: [operation], _count: { restrictions: 1 } };
const snapshot: StoredScope = { membership, config, legacyNumberId: 'sales-wa' };

test('stored active grants produce explicit operation pair', () => {
  assert.deepEqual(scopeFromStored(identity, snapshot), {
    kind: 'restricted', tenantId: 'tenant-a', allowed: [{ pipelineId: 'credit', whatsappConnectionId: 'credit-wa' }],
  });
});
test('empty grants, inactive membership, stale role, missing configuration deny', () => {
  for (const stored of [
    { ...snapshot, membership: { ...membership, restriction: { grants: [] } } },
    { ...snapshot, membership: { ...membership, status: 'inactive' } },
    { ...snapshot, membership: { ...membership, role: 'owner' } },
    { ...snapshot, membership: null },
    { ...snapshot, config: null },
    { ...snapshot, config: { ...config, enabled: false } },
  ]) assert.equal(scopeFromStored(identity, stored).kind, 'deny');
});
test('ordinary member excludes reserved operations; disabled nonempty config cannot expose them', () => {
  const ordinary = { ...snapshot, membership: { ...membership, restriction: null } };
  assert.equal(scopeFromStored(identity, ordinary).kind, 'commercial');
  assert.equal(scopeFromStored(identity, { ...ordinary, config: { ...config, enabled: false } }).kind, 'deny');
  assert.equal(scopeFromStored(identity, { ...ordinary, config: null }).kind, 'legacy');
});
test('archived pipeline and disconnected or revoked number deny rather than disappear from reservations', () => {
  for (const op of [
    { ...operation, pipeline: { isArchived: true } },
    { ...operation, whatsapp: { status: 'disconnected', revokedAt: null } },
    { ...operation, whatsapp: { status: 'connected', revokedAt: new Date('2026-12-01') } },
  ]) assert.equal(scopeFromStored(identity, { ...snapshot, config: { ...config, operations: [op] } }).kind, 'deny');
});
test('owner must have direct active owner membership and no restrictive marker', () => {
  const owner = { ...identity, role: 'owner' };
  assert.equal(scopeFromStored(owner, snapshot).kind, 'deny');
  assert.equal(scopeFromStored(owner, { ...snapshot, membership: { ...membership, role: 'owner', restriction: null } }).kind, 'owner');
  assert.equal(scopeFromStored(owner, { ...snapshot, membership: { ...membership, role: 'owner' } }).kind, 'deny');
});
