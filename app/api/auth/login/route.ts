import { stagingConfigUiAllowed, CESSAO_QA_DEVELOPER_EMAIL } from '@/lib/cessao-credit/config-policy';
import { CESSAO_QA_TENANT_ID } from '@/lib/cessao-credit/staging-target';
import { NextResponse } from 'next/server';
import { getClientIp, rateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { prisma } from '@/lib/prisma';
import { verifyPassword } from '@/lib/auth';
import { startSessionOrMfa } from '@/lib/mfa/server';
import { loginSchema } from '@/lib/schemas';
import { logAudit } from '@/lib/audit';
import { logPlatformAudit } from '@/lib/platform-audit';
import { getBusinessGroupAccessesForUser, mapBusinessGroupRoleToTenantRole } from '@/lib/business-groups';
import { decideLoginTenant } from '@/lib/auth/tenant-login-selection';


function logLogin(event: string, metadata: Record<string, unknown>) {
  console.info('[auth/login][POST]', { event, ...metadata });
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const bodyForRate = await req.clone().json().catch(() => ({} as any));
  const emailForRate = String(bodyForRate?.email || '').trim().toLowerCase();
  const rlIp = await rateLimit({ key: `login:ip:${ip}`, limit: 10, windowMs: 10 * 60 * 1000 });
  if (!rlIp.allowed) return rateLimitResponse(rlIp);
  if (emailForRate) { const rlEmail = await rateLimit({ key: `login:email:${emailForRate}`, limit: 5, windowMs: 10 * 60 * 1000 }); if (!rlEmail.allowed) return rateLimitResponse(rlEmail); }

  try {
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      logLogin('validation_failed', { ip, issues: parsed.error.issues.map((issue) => issue.message) });
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
    }
    const { email, password } = parsed.data;
    const normalizedEmail = email.trim().toLowerCase();

    const cessaoUi=stagingConfigUiAllowed(process.env);
    if(cessaoUi&&(normalizedEmail!==CESSAO_QA_DEVELOPER_EMAIL||
      (parsed.data.tenantId!==undefined&&parsed.data.tenantId!==CESSAO_QA_TENANT_ID)))
      return NextResponse.json({error:'Credenciais inválidas'},{status:401});
    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user || (cessaoUi&&user.globalRole!=='developer_account')) {
      logLogin('invalid_credentials', { ip, email: normalizedEmail, reason: 'user_not_found' });
      return NextResponse.json({ error: 'Credenciais inválidas' }, { status: 401 });
    }

    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) {
      logLogin('invalid_credentials', { ip, email: normalizedEmail, userId: user.id, reason: 'password_mismatch' });
      return NextResponse.json({ error: 'Credenciais inválidas' }, { status: 401 });
    }

    if (user.globalRole === 'platform_admin') {
      const mfaGate = await startSessionOrMfa({
        userId: user.id,
        tenantId: '',
        role: 'platform_admin',
        email: user.email,
        name: user.name,
        tenantSlug: '',
        globalRole: 'platform_admin',
      }, { ok: true, platformAdmin: true });
      if (mfaGate) return mfaGate;
      logLogin('platform_admin_success', { ip, email: normalizedEmail, userId: user.id });
      return NextResponse.json({ ok: true, platformAdmin: true });
    }

    // Um vínculo ativo com grupo empresarial é uma autorização de login por si só.
    // O usuário entra no hub do grupo sem depender de AllowedUser/TenantUser técnico.
    const groupState = await getBusinessGroupAccessesForUser(prisma, user.id);
    // A scoped developer uses the ordinary company selector, never the
    // business-group hub as an implicit shortcut into client configurations.
    // Grant/allowlist/tenant membership are revalidated after selection.
    const hasDeveloperGrants = await prisma.developerTenantGrant.count({
      where: { userId: user.id, revokedAt: null },
    }) > 0;
    const businessGroupAccess = groupState.schemaReady && groupState.accesses.length > 0 && !hasDeveloperGrants;
    if (businessGroupAccess) {
      const primaryGroup = groupState.accesses[0];
      const groupSessionRole = mapBusinessGroupRoleToTenantRole(primaryGroup.role);
      const mfaGate = await startSessionOrMfa({
        userId: user.id,
        tenantId: '',
        role: groupSessionRole,
        email: user.email,
        name: user.name,
        tenantSlug: '',
        globalRole: null,
      }, { ok: true, platformAdmin: false, businessGroupAccess: true });
      if (mfaGate) return mfaGate;

      try {
        await logPlatformAudit({
          tenantId: null,
          userId: user.id,
          entityType: 'session',
          entityId: user.id,
          action: 'auth.group_login',
          metadata: {
            email: user.email,
            businessGroupId: primaryGroup.id,
            businessGroupName: primaryGroup.name,
            businessGroupRole: primaryGroup.role,
          },
        });
      } catch (auditError) {
        console.error('[auth/login][POST][group-audit]', auditError);
      }

      logLogin('group_success', {
        ip,
        email: normalizedEmail,
        userId: user.id,
        businessGroupId: primaryGroup.id,
        businessGroupRole: primaryGroup.role,
      });
      return NextResponse.json({ ok: true, platformAdmin: false, businessGroupAccess: true });
    }

    const memberships = await prisma.tenantUser.findMany({
      where: { userId: user.id, status: 'active' },
      include: { tenant: true },
      orderBy: { createdAt: 'desc' },
    });

    if (memberships.length === 0) {
      logLogin('forbidden_no_active_membership', { ip, email: normalizedEmail, userId: user.id });
      return NextResponse.json({ error: 'Sem empresa associada ou conta inativa' }, { status: 403 });
    }

    type MembershipRow = { tenantId: string; role: string; tenant: { name: string; slug: string; status: string }; [key: string]: unknown };
    type AllowedRow = { tenantId: string; id: string; [key: string]: unknown };
    const typedMemberships = memberships as MembershipRow[];

    const allowedUsers = await prisma.allowedUser.findMany({
      where: {
        email: normalizedEmail,
        active: true,
        status: 'active',
        tenantId: { in: typedMemberships.map((m) => m.tenantId) },
      },
    });

    const allowedByTenant = new Map<string, AllowedRow>((allowedUsers as AllowedRow[]).map((allowed) => [allowed.tenantId, allowed]));
    // Dedicated developer identities may select only tenant-scoped, active grants.
    // They always choose the target company before the MFA challenge, even with one grant.
    const authorizedTenantIds = new Set(allowedByTenant.keys());
    if (user.globalRole === 'developer_account') {
      const grants = await prisma.developerTenantGrant.findMany({
        where: { userId: user.id, revokedAt: null },
        select: { tenantId: true },
      });
      const scoped = new Set(grants.map(grant => grant.tenantId));
      for (const tenantId of authorizedTenantIds) {
        if (!scoped.has(tenantId)) authorizedTenantIds.delete(tenantId);
      }
    }
    const decision = decideLoginTenant(typedMemberships, authorizedTenantIds, parsed.data.tenantId);
    if (user.globalRole === 'developer_account' && !parsed.data.tenantId && decision.kind === 'ready') {
      return NextResponse.json({
        ok: true, tenantSelectionRequired: true,
        tenants: [{ id: decision.membership.tenantId, name: decision.membership.tenant.name, slug: decision.membership.tenant.slug }],
      }, { headers: { 'Cache-Control': 'no-store' } });
    }
    // Never create a session or MFA challenge until the tenant is explicitly chosen.
    // Only return options after the user's password is proven valid.
    if (decision.kind === 'choose') {
      logLogin('tenant_selection_required', { ip, userId: user.id, eligibleTenants: decision.choices.length });
      return NextResponse.json({ ok: true, tenantSelectionRequired: true, tenants: decision.choices },
        { headers: { 'Cache-Control': 'no-store' } });
    }
    const selectedMembership = decision.kind === 'ready' ? decision.membership : null;

    if (!selectedMembership) {
      logLogin('forbidden_no_active_allowed_tenant', {
        ip,
        email: normalizedEmail,
        userId: user.id,
        memberships: memberships.length,
        allowedUsers: allowedUsers.length,
      });
      return NextResponse.json({ error: 'Este e-mail não possui uma empresa ativa associada.' }, { status: 403 });
    }

    const selectedAllowedUser = allowedByTenant.get(selectedMembership.tenantId);

    const mfaGate = await startSessionOrMfa({
      userId: user.id,
      tenantId: selectedMembership.tenantId,
      role: selectedMembership.role,
      email: user.email,
      name: user.name,
      tenantSlug: selectedMembership.tenant.slug,
      globalRole: null,
    }, { ok: true, platformAdmin: false, businessGroupAccess: false });
    if (mfaGate) return mfaGate;

    await prisma.tenant.update({ where: { id: selectedMembership.tenantId }, data: { lastLoginAt: new Date() } });

    try {
      await logAudit({
        tenantId: selectedMembership.tenantId, userId: user.id,
        entityType: 'session', entityId: user.id, action: 'auth.login',
        metadata: {
          email: user.email,
          role: selectedMembership.role,
          allowedUserId: (selectedAllowedUser as AllowedRow | undefined)?.id,
          businessGroupAccess: false,
        },
      });
    } catch (auditError) {
      const err = auditError as { message?: string; code?: string; meta?: unknown; stack?: string };
      console.error('[auth/login][POST][audit]', {
        message: err?.message,
        code: err?.code,
        meta: err?.meta,
        stack: err?.stack,
      });
    }

    logLogin('success', {
      ip,
      email: normalizedEmail,
      userId: user.id,
      tenantId: selectedMembership.tenantId,
      role: selectedMembership.role,
      businessGroupAccess: false,
    });
    return NextResponse.json({ ok: true, platformAdmin: false, businessGroupAccess: false });
  } catch (error: unknown) {
    const err = error as { message?: string; code?: string; meta?: unknown; stack?: string };
    console.error('[auth/login][POST]', {
      message: err?.message,
      code: err?.code,
      meta: err?.meta,
      stack: err?.stack,
    });
    return NextResponse.json({ error: 'Erro no login' }, { status: 500 });
  }
}