import { resolveOperationScope, type OperationScope } from './policy';

export type ScopeIdentity = { tenantId: string; userId: string; role: string };
export type StoredScope = {
  membership: { id: string; role: string; status: string; restriction: { grants: { pipelineId: string }[] } | null } | null;
  config: { enabled: boolean; operations: { pipelineId: string; whatsappConnectionId: string; pipeline: { isArchived: boolean }; whatsapp: { status: string; revokedAt: Date | null } }[]; _count: { restrictions: number } } | null;
  legacyNumberId: string | null;
};

/** Inputs must originate from a verified session and a single tenant-bound DB snapshot. */
export function scopeFromStored(identity: ScopeIdentity, stored: StoredScope): OperationScope {
  const deny: OperationScope = { kind: 'deny', tenantId: identity.tenantId };
  const { membership, config } = stored;
  if (!identity.tenantId || !identity.userId || !membership || membership.status !== 'active') return deny;
  // No group-derived or stale elevated role can override the direct membership.
  // Technical developer configuration is separate from reading customer data.
  if (identity.role !== membership.role) return deny;
  const restricted = membership.restriction !== null;
  const allowedPipelineIds = membership.restriction?.grants.map(g => g.pipelineId) ?? [];
  if (!config) return restricted ? deny : resolveOperationScope({ state: 'disabled' }, { ...identity, active: true, restricted, allowedPipelineIds });
  // Turning off or partially configuring a previously reserved operation must never widen access.
  if (!config.enabled) {
    if (config.operations.length || config._count.restrictions || restricted) return deny;
    return resolveOperationScope({ state: 'disabled' }, { ...identity, active: true, restricted, allowedPipelineIds });
  }
  // Disconnected or archived resources remain reserved; block all operation reads until fixed.
  if (config.operations.some(op => op.pipeline.isArchived || op.whatsapp.status !== 'connected' || op.whatsapp.revokedAt !== null)) return deny;
  return resolveOperationScope({
    state: 'enabled', tenantId: identity.tenantId, legacyNumberId: stored.legacyNumberId,
    operations: config.operations.map(op => ({ pipelineId: op.pipelineId, whatsappConnectionId: op.whatsappConnectionId })),
  }, { ...identity, active: true, restricted, allowedPipelineIds });
}
