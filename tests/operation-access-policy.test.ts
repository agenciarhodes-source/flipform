import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveOperationScope, operationPipelineWhere, operationLeadWhere, operationConversationWhere, mayUseOperationPipeline, mayUseOperationConversation, type Membership, type OperationConfig } from '../lib/operation-access/policy';

const member: Membership = { tenantId: 'company-a', userId: 'agent-a', role: 'agent', active: true, restricted: true, allowedPipelineIds: ['credit'] };
const enabled: OperationConfig = { state: 'enabled', tenantId: 'company-a', operations: [{ pipelineId: 'credit', whatsappConnectionId: 'credit-wa' }, { pipelineId: 'other', whatsappConnectionId: 'other-wa' }], legacyNumberId: 'sales-wa' };
const credit = { tenantId: 'company-a', pipelineId: 'credit' };
const sales = { tenantId: 'company-a', pipelineId: 'sales' };
const chat = { tenantId: 'company-a', channel: 'whatsapp', whatsappConnectionId: 'credit-wa', lead: credit };

test('restricted agent only gets explicitly paired pipeline and WhatsApp', () => {
  const s = resolveOperationScope(enabled, member);
  assert.equal(s.kind, 'restricted');
  assert.equal(mayUseOperationPipeline(s, credit), true);
  assert.equal(mayUseOperationPipeline(s, sales), false);
  assert.equal(mayUseOperationPipeline(s, { ...credit, tenantId: 'company-b' }), false);
  assert.equal(mayUseOperationConversation(s, chat), true);
  for (const invalid of [
    { ...chat, channel: 'instagram' },
    { ...chat, whatsappConnectionId: 'sales-wa' },
    { ...chat, whatsappConnectionId: null },
    { ...chat, lead: null },
    { ...chat, lead: sales },
    { ...chat, lead: { ...credit, tenantId: 'company-b' } },
    { ...chat, tenantId: 'company-b' },
  ]) assert.equal(mayUseOperationConversation(s, invalid), false);
  assert.deepEqual(operationPipelineWhere(s), { tenantId: 'company-a', id: { in: ['credit'] } });
  assert.deepEqual(operationLeadWhere(s), { tenantId: 'company-a', pipelineId: { in: ['credit'] } });
  assert.deepEqual(operationConversationWhere(s), { tenantId: 'company-a', channel: 'whatsapp', OR: [{ whatsappConnectionId: 'credit-wa', lead: { is: { tenantId: 'company-a', pipelineId: 'credit' } } }] });
});

test('revocation, unavailable config, role change and tenant mismatch deny, never broaden', () => {
  for (const [config, m] of [
    [enabled, { ...member, allowedPipelineIds: [] }],
    [enabled, { ...member, allowedPipelineIds: ['missing'] }],
    [enabled, { ...member, active: false }],
    [enabled, { ...member, role: 'owner' }],
    [enabled, { ...member, tenantId: 'company-b' }],
    [{ state: 'unavailable' }, member],
    [{ state: 'disabled' }, member],
  ] as [OperationConfig, Membership][]) {
    const s = resolveOperationScope(config, m);
    assert.equal(s.kind, 'deny');
    assert.deepEqual(operationLeadWhere(s), { tenantId: m.tenantId, id: { in: [] } });
    assert.equal(mayUseOperationConversation(s, chat), false);
  }
});

test('ordinary commercial members are denied reserved pipelines and numbers even when assigned', () => {
  for (const role of ['agent', 'admin', 'manager', 'viewer', 'developer']) {
    const s = resolveOperationScope(enabled, { ...member, role, restricted: false, allowedPipelineIds: [] });
    assert.equal(s.kind, 'commercial');
    assert.equal(mayUseOperationPipeline(s, credit), false);
    assert.equal(mayUseOperationPipeline(s, sales), true);
    assert.equal(mayUseOperationConversation(s, chat), false);
    assert.equal(mayUseOperationConversation(s, { ...chat, lead: sales }), false);
    assert.equal(mayUseOperationConversation(s, { ...chat, whatsappConnectionId: 'sales-wa' }), false);
    assert.equal(mayUseOperationConversation(s, { ...chat, lead: sales, whatsappConnectionId: 'sales-wa' }), true);
    assert.equal(mayUseOperationConversation(s, { ...chat, lead: sales, whatsappConnectionId: null }), true);
    assert.equal(mayUseOperationConversation(s, { ...chat, lead: null }), false);
    assert.equal(mayUseOperationConversation(s, { ...chat, channel: 'instagram', lead: sales, whatsappConnectionId: null }), true);
  }
});

test('owner retains tenant visibility; explicitly disabled configuration retains legacy for unscoped members', () => {
  const owner = { ...member, role: 'owner', restricted: false, allowedPipelineIds: [] };
  const s = resolveOperationScope(enabled, owner);
  assert.equal(s.kind, 'owner');
  assert.equal(mayUseOperationPipeline(s, credit), true);
  assert.equal(mayUseOperationPipeline(s, sales), true);
  assert.equal(mayUseOperationConversation(s, { ...chat, tenantId: 'company-b' }), false);
  assert.equal(resolveOperationScope({ state: 'disabled' }, { ...owner, role: 'agent' }).kind, 'legacy');
});

test('multiple grants preserve pairs and do not permit cross-operation conversation linkage', () => {
  const s = resolveOperationScope(enabled, { ...member, allowedPipelineIds: ['credit', 'other'] });
  assert.equal(mayUseOperationConversation(s, { ...chat, whatsappConnectionId: 'other-wa' }), false);
  assert.equal(mayUseOperationConversation(s, { ...chat, whatsappConnectionId: 'other-wa', lead: { ...credit, pipelineId: 'other' } }), true);
});

test('ambiguous config and reserved legacy number fail closed', () => {
  const duplicate: OperationConfig = { ...enabled, operations: [{ pipelineId: 'credit', whatsappConnectionId: 'credit-wa' }, { pipelineId: 'other', whatsappConnectionId: 'credit-wa' }] };
  assert.equal(resolveOperationScope(duplicate, member).kind, 'deny');
  const s = resolveOperationScope({ ...enabled, legacyNumberId: 'credit-wa' }, { ...member, restricted: false, allowedPipelineIds: [] });
  assert.equal(mayUseOperationConversation(s, { ...chat, lead: sales, whatsappConnectionId: null }), false);
});
