import { stagingOperationApiPermitted } from './operation-access/staging-perimeter';
import { operationQaApiPermitted } from './operation-access/qa-read-policy';
// Server-only: wraps API handlers with permission checks. Importa lib/auth (jsonwebtoken).
import 'server-only';
import { resolveRouteContext } from '@/lib/http/route-context';
import { NextResponse, type NextRequest } from 'next/server';
import { getSessionFromRequest, getVerifiedSessionFromRequest, type SessionPayload } from './auth';
import { tenantAccessAllowed, tenantPlanSlug } from './session-access';
import { INBOX_PLAN_BLOCKED_MESSAGE, inboxPlanBlocksPermission, isInboxOnlyPlan } from './billing/inbox-plan-rules';
import { permissionWorksWhenBlocked } from './session-access-rules';
import { can, type PermissionKey } from './rbac';
import { developerApiAllowed } from './developer-access/route-policy';

// Re-exporta tudo do rbac client-safe para conveniencia em APIs.
export * from './rbac';

export function withPermission<T = any>(
  permission: PermissionKey,
  handler: (req: NextRequest, session: SessionPayload, ctx: T) => Promise<NextResponse> | NextResponse,
) {
  return async (req: NextRequest, rawCtx: any) => {
    const ctx = await resolveRouteContext(rawCtx as T);
    if (!getSessionFromRequest(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    // Role and access come from the database on every request (security protocol S2).
    const session = await getVerifiedSessionFromRequest(req);
    if (!session) return NextResponse.json({ error: 'Sua sessão terminou. Entre novamente.', code: 'session_revoked' }, { status: 401 });
    if (!developerApiAllowed(req.nextUrl.pathname, session.role)) {
      return NextResponse.json({ error: 'Configuração exclusiva do Desenvolvedor.' }, { status: 403 });
    }
    if (!can(session.role, permission)) {
      return NextResponse.json({ error: 'Você não tem permissão para acessar esta funcionalidade.', required: permission }, { status: 403 });
    }
    // A blocked company keeps only what it needs to pay; everything else stops, as in withAuth.
    if (!permissionWorksWhenBlocked(permission)) {
      const tenant = await tenantAccessAllowed(session);
      if (!tenant.allow) {
        return NextResponse.json({
          error: 'Acesso bloqueado. Entre em contato com o administrador.',
          code: 'tenant_blocked', status: tenant.status, reason: tenant.reason,
        }, { status: 403 });
      }
    }
    // Plano Inbox: the modules outside the attendance answer as not part of the plan.
    if (inboxPlanBlocksPermission(permission) && session.globalRole !== 'platform_admin' && session.tenantId
      && isInboxOnlyPlan(await tenantPlanSlug(session.tenantId))) {
      return NextResponse.json({ error: INBOX_PLAN_BLOCKED_MESSAGE, code: 'INBOX_PLAN_MODULE' }, { status: 403 });
    }
    if (!operationQaApiPermitted(process.env, req.nextUrl.hostname, req.method, req.nextUrl.pathname)) {
      return NextResponse.json({ error: 'Rota indisponível na homologação de operações.' }, { status: 403 });
    }
    if (!stagingOperationApiPermitted(process.env, session.tenantId, req.method, req.nextUrl.pathname)) {
      return NextResponse.json({error:'Operação em homologação isolada.',code:'OPERATION_PERIMETER'}, {status:403,headers:{'Cache-Control':'no-store'}});
    }
    return handler(req, session, ctx);
  };
}
