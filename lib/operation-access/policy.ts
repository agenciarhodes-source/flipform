import type { Prisma } from '@prisma/client';

/**
 * CC-02: additive operation boundary, NOT a replacement for RBAC or ownership.
 * This module is intentionally not wired to live routes until the full route inventory,
 * trusted server-side configuration loader and migration gates have been validated.
 * The caller must resolve membership and resource tenancy from the database.
 */
export type Operation = { pipelineId: string; whatsappConnectionId: string };
export type OperationConfig =
  | { state: 'disabled' }
  | { state: 'unavailable' }
  | { state: 'enabled'; tenantId: string; operations: readonly Operation[]; legacyNumberId: string | null };
export type Membership = {
  tenantId: string; userId: string; role: string; active: boolean;
  /** Restricted remains true after the last grant is revoked. */
  restricted: boolean; allowedPipelineIds: readonly string[];
};
export type OperationScope =
  | { kind: 'deny'; tenantId: string }
  | { kind: 'legacy' | 'owner'; tenantId: string }
  | { kind: 'commercial'; tenantId: string; reserved: readonly Operation[]; legacyNumberId: string | null }
  | { kind: 'restricted'; tenantId: string; allowed: readonly Operation[] };

function validId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 200 && id === id.trim();
}
const roles = new Set(['owner', 'admin', 'manager', 'agent', 'viewer', 'developer']);
export function resolveOperationScope(config: OperationConfig, membership: Membership): OperationScope {
  const tenantId = membership.tenantId;
  const deny: OperationScope = { kind: 'deny', tenantId };
  if (!validId(tenantId) || !validId(membership.userId) || membership.active !== true ||
      !roles.has(membership.role) || typeof membership.restricted !== 'boolean' ||
      !Array.isArray(membership.allowedPipelineIds) || !membership.allowedPipelineIds.every(validId)) return deny;
  if (config.state === 'disabled') return membership.restricted ? deny : { kind: 'legacy', tenantId };
  if (config.state !== 'enabled' || config.tenantId !== tenantId ||
      !Array.isArray(config.operations) || !config.operations.length ||
      (config.legacyNumberId !== null && !validId(config.legacyNumberId))) return deny;
  if (config.operations.some(op => !op || !validId(op.pipelineId) || !validId(op.whatsappConnectionId))) return deny;
  if (new Set(config.operations.map(op => op.pipelineId)).size !== config.operations.length ||
      new Set(config.operations.map(op => op.whatsappConnectionId)).size !== config.operations.length) return deny;
  // No grant, role change or platform/developer role can silently expand a restricted membership.
  if (membership.restricted) {
    if (membership.role !== 'agent' || !membership.allowedPipelineIds.length ||
        membership.allowedPipelineIds.some(id => !config.operations.some(op => op.pipelineId === id))) return deny;
    return { kind: 'restricted', tenantId, allowed: config.operations.filter(op => membership.allowedPipelineIds.includes(op.pipelineId)).map(op => ({ ...op })) };
  }
  if (membership.allowedPipelineIds.length) return deny; // inconsistent assignment
  if (membership.role === 'owner') return { kind: 'owner', tenantId };
  return { kind: 'commercial', tenantId, reserved: config.operations.map(op => ({ ...op })), legacyNumberId: config.legacyNumberId };
}

/** Always AND these conditions with the existing permission, assignee and request filters. */
export function operationPipelineWhere(scope: OperationScope): Prisma.PipelineWhereInput {
  const tenant = { tenantId: scope.tenantId };
  if (scope.kind === 'deny') return { ...tenant, id: { in: [] } };
  if (scope.kind === 'restricted') return { ...tenant, id: { in: scope.allowed.map(op => op.pipelineId) } };
  if (scope.kind === 'commercial') return { ...tenant, id: { notIn: scope.reserved.map(op => op.pipelineId) } };
  return tenant;
}
export function operationLeadWhere(scope: OperationScope): Prisma.LeadWhereInput {
  const tenant = { tenantId: scope.tenantId };
  if (scope.kind === 'deny') return { ...tenant, id: { in: [] } };
  if (scope.kind === 'restricted') return { ...tenant, pipelineId: { in: scope.allowed.map(op => op.pipelineId) } };
  if (scope.kind === 'commercial') return { ...tenant, pipelineId: { notIn: scope.reserved.map(op => op.pipelineId) } };
  return tenant;
}
export function operationConversationWhere(scope: OperationScope): Prisma.ConversationWhereInput {
  const tenantId = scope.tenantId;
  const tenant = { tenantId };
  if (scope.kind === 'deny') return { ...tenant, id: { in: [] } };
  if (scope.kind === 'restricted') return {
    ...tenant, channel: 'whatsapp',
    OR: scope.allowed.map(op => ({
      whatsappConnectionId: op.whatsappConnectionId,
      lead: { is: { tenantId, pipelineId: op.pipelineId } },
    })),
  };
  if (scope.kind === 'commercial') {
    const ids = scope.reserved.map(op => op.whatsappConnectionId);
    const safeLegacy = scope.legacyNumberId !== null && !ids.includes(scope.legacyNumberId);
    return {
      ...tenant,
      AND: [
        { OR: [{ leadId: null }, { lead: { is: { tenantId, pipelineId: { notIn: scope.reserved.map(op => op.pipelineId) } } } }] },
        { OR: [
          { AND: [{ channel: { not: 'whatsapp' } }, { whatsappConnectionId: null }] },
          { whatsappConnectionId: { notIn: ids, not: null } },
          ...(safeLegacy ? [{ channel: 'whatsapp', whatsappConnectionId: null }] : []),
        ] },
      ],
    };
  }
  return tenant;
}

export function mayUseOperationPipeline(scope: OperationScope, resource: { tenantId: string; pipelineId: string }): boolean {
  if (scope.tenantId !== resource.tenantId || !validId(resource.pipelineId) || scope.kind === 'deny') return false;
  if (scope.kind === 'restricted') return scope.allowed.some(op => op.pipelineId === resource.pipelineId);
  if (scope.kind === 'commercial') return !scope.reserved.some(op => op.pipelineId === resource.pipelineId);
  return true;
}

/** Never use phone, CPF or conversation assignment as proof of operation membership. */
export function mayUseOperationConversation(scope: OperationScope, resource: {
  tenantId: string; channel: string; whatsappConnectionId: string | null;
  lead: { tenantId: string; pipelineId: string } | null;
}): boolean {
  if (scope.tenantId !== resource.tenantId || scope.kind === 'deny') return false;
  if (resource.lead && !mayUseOperationPipeline(scope, resource.lead)) return false;
  if (scope.kind === 'restricted') return resource.channel === 'whatsapp' && resource.lead !== null &&
    scope.allowed.some(op => op.whatsappConnectionId === resource.whatsappConnectionId && op.pipelineId === resource.lead?.pipelineId);
  if (scope.kind === 'commercial') {
    const id = resource.whatsappConnectionId;
    if (id !== null) return !scope.reserved.some(op => op.whatsappConnectionId === id);
    if (resource.channel !== 'whatsapp') return true;
    return scope.legacyNumberId !== null && !scope.reserved.some(op => op.whatsappConnectionId === scope.legacyNumberId);
  }
  return true;
}
