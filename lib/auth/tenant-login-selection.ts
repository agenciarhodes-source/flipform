/**
 * A choice is shown only AFTER the password is validated.
 * AllowedUser and active TenantUser must both grant access; never infer
 * authorization from the existence of a membership alone.
 */
export type LoginTenantMembership = {
  tenantId: string;
  role: string;
  tenant: { name: string; slug: string; status: string };
};
export type LoginTenantChoice = { id: string; name: string; slug: string };
export type LoginTenantDecision =
  | { kind: 'denied' }
  | { kind: 'choose'; choices: LoginTenantChoice[] }
  | { kind: 'ready'; membership: LoginTenantMembership };

const BLOCKED_TENANT_STATUSES = new Set(['suspended', 'blocked', 'canceled', 'inactive']);

export function decideLoginTenant(
  memberships: readonly LoginTenantMembership[],
  activeAllowlistTenantIds: ReadonlySet<string>,
  requestedTenantId?: string,
): LoginTenantDecision {
  const eligible = memberships.filter(m => activeAllowlistTenantIds.has(m.tenantId)
    && !BLOCKED_TENANT_STATUSES.has(m.tenant.status));
  if (requestedTenantId) {
    const selected = eligible.find(m => m.tenantId === requestedTenantId);
    return selected ? { kind: 'ready', membership: selected } : { kind: 'denied' };
  }
  if (eligible.length === 0) return { kind: 'denied' };
  if (eligible.length === 1) return { kind: 'ready', membership: eligible[0] };
  return {
    kind: 'choose',
    choices: eligible.map(m => ({ id: m.tenantId, name: m.tenant.name, slug: m.tenant.slug })),
  };
}

/** Validate the password-gated tenant chooser response, including a single
 * explicitly authorized company. This is presentation validation only; the
 * server must revalidate the requested tenant and MFA on submission. */
export function parseLoginTenantChoices(value: unknown): LoginTenantChoice[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const ids = new Set<string>();
  const choices: LoginTenantChoice[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' ||
      typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id) ||
      typeof item.name !== 'string' || !item.name.trim() ||
      typeof item.slug !== 'string' || !item.slug.trim()) return null;
    ids.add(item.id);
    choices.push({ id: item.id, name: item.name, slug: item.slug });
  }
  return choices;
}
