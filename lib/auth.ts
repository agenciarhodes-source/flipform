import { stagingOperationApiPermitted, stagingOperationPerimeterEnabled } from './operation-access/staging-perimeter';
import { operationQaApiPermitted } from './operation-access/qa-read-policy';
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { resolveRouteContext } from "./http/route-context";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "./prisma";
import {
  signSessionToken,
  verifySessionToken,
  type JwtSessionPayload,
} from "./jwt";
import { evaluateBillingAccess } from "./billing-access";
import { developerApiAllowed } from './developer-access/route-policy';

const COOKIE_NAME = "flipform_token";
const MAX_AGE = 60 * 60 * 24 * 7; // 7 days

function isSecureRequest(): boolean {
  if (process.env.NODE_ENV === "production") return true;
  const forwardedProto = process.env.TRUST_PROXY_PROTO;
  if (forwardedProto && forwardedProto.toLowerCase() === "https") return true;
  return false;
}

function getSameSite(): "lax" | "strict" | "none" {
  const raw = (process.env.COOKIE_SAMESITE || "lax").toLowerCase();
  if (raw === "strict" || raw === "none") return raw;
  return "lax";
}

export interface SessionPayload extends JwtSessionPayload {
  userId: string;
  // tenantId é '' apenas para sessões de platform admin sem tenant
  tenantId: string;
  role: string;
  email: string;
  name: string;
  tenantSlug: string;
  globalRole?: string | null;
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(
  plain: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function signToken(payload: SessionPayload): string {
  return signSessionToken(payload);
}

export function verifyToken(token: string): SessionPayload | null {
  return verifySessionToken(token);
}

export async function setSessionCookie(payload: SessionPayload) {
  // The current session version goes into the token: ending sessions raises it in the database.
  const sv = await prisma.user
    .findUnique({ where: { id: payload.userId }, select: { sessionVersion: true } })
    .then((user) => user?.sessionVersion ?? 0)
    .catch(() => 0);
  const token = signToken({ ...payload, sv });
  (await cookies()).set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: isSecureRequest(),
    sameSite: getSameSite(),
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function clearSessionCookie() {
  (await cookies()).set(COOKIE_NAME, "", {
    httpOnly: true,
    secure: isSecureRequest(),
    sameSite: getSameSite(),
    path: "/",
    maxAge: 0,
  });
}

async function readCookieToken(): Promise<string | undefined> {
  const c = await cookies();
  return c.get(COOKIE_NAME)?.value;
}

export async function getSession(): Promise<SessionPayload | null> {
  const token = await readCookieToken();
  if (!token) return null;
  const raw = verifyToken(token);
  if (raw && stagingOperationPerimeterEnabled(process.env, raw.tenantId)) return null;
  // Server-rendered pages still using getSession must never trust a stale
  // privileged developer claim: revalidate revocation and MFA against DB.
  if (raw?.role === 'developer') return verifiedSession(raw);
  return raw;
}

export function getSessionFromRequest(req: NextRequest): SessionPayload | null {
  const token = req.cookies.get(COOKIE_NAME)?.value;
  if (!token) return null;
  return verifyToken(token);
}

/**
 * The session as the database says it is now (security protocol S2): null when the person was
 * removed from the company, the session was ended on every device or the user no longer exists.
 * The role and the Super Admin flag come from the database, not from the 7-day token.
 */
export async function verifiedSession(session: SessionPayload | null): Promise<SessionPayload | null> {
  if (!session) return null;
  const { verifySessionAccess } = await import("./session-access");
  const verified = await verifySessionAccess(session);
  return verified.ok ? verified.session : null;
}

export async function getVerifiedSessionFromRequest(req: NextRequest): Promise<SessionPayload | null> {
  return verifiedSession(getSessionFromRequest(req));
}

export async function getVerifiedSession(): Promise<SessionPayload | null> {
  const token = await readCookieToken();
  const raw = token ? verifyToken(token) : null;
  if (raw && stagingOperationPerimeterEnabled(process.env, raw.tenantId)) return null;
  return verifiedSession(raw);
}

const SESSION_ENDED = { error: "Sua sessão terminou. Entre novamente.", code: "session_revoked" };

export async function requireSession(): Promise<SessionPayload> {
  const session = await getSession();
  if (!session) {
    throw new Response("Unauthorized", { status: 401 });
  }
  return session;
}

/**
 * Tenant statuses que BLOQUEIAM acesso à aplicação.
 */
const BLOCKED_STATUSES = new Set([
  "suspended",
  "blocked",
  "canceled",
  "inactive",
]);

/**
 * Wraps an API handler. Verifies session and injects it.
 * All private endpoints MUST use this to ensure tenant isolation.
 *
 * Bloqueia tenant com status em BLOCKED_STATUSES (403 com error code).
 * Platform admins sem tenantId não são afetados.
 */
export function withAuth<T = any>(
  handler: (
    req: NextRequest,
    session: SessionPayload,
    ctx: T,
  ) => Promise<NextResponse> | NextResponse,
) {
  return async (req: NextRequest, rawCtx: any) => {
    const ctx = await resolveRouteContext(rawCtx as T);
    if (!getSessionFromRequest(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const session = await getVerifiedSessionFromRequest(req);
    if (!session) return NextResponse.json(SESSION_ENDED, { status: 401 });
    // Meta's platform-managed OAuth callback is a separately checked Super Admin flow.
    const platformMetaCallback = session.globalRole === 'platform_admin'
      && req.nextUrl.pathname === '/api/integrations/meta/callback';
    if (!developerApiAllowed(req.nextUrl.pathname, session.role) && !platformMetaCallback) {
      return NextResponse.json({ error: 'Configuração exclusiva do Desenvolvedor.' }, { status: 403 });
    }
    // Tenant gating (apenas se a sessão tem tenantId). Super Admin nunca é bloqueado.
    if (session.tenantId && session.globalRole !== "platform_admin") {
      const tenant = await prisma.tenant.findUnique({
        where: { id: session.tenantId },
        select: { status: true },
      });
      if (!tenant) {
        return NextResponse.json(
          { error: "Tenant não encontrado" },
          { status: 401 },
        );
      }

      const subscription = await prisma.subscription.findFirst({
        where: { tenantId: session.tenantId },
        select: { status: true, gracePeriodEndsAt: true },
        orderBy: { createdAt: "desc" },
      });
      const access = evaluateBillingAccess({
        tenantStatus: tenant.status,
        subscriptionStatus: subscription?.status,
        gracePeriodEndsAt: subscription?.gracePeriodEndsAt,
      });

      if (!access.allowAccess) {
        return NextResponse.json(
          {
            error: "Acesso bloqueado. Entre em contato com o administrador.",
            code: "tenant_blocked",
            status: tenant.status,
            reason: access.reason,
          },
          { status: 403 },
        );
      }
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

/**
 * Para rotas administrativas da plataforma (/admin/* APIs).
 * Requer usuário com globalRole === 'platform_admin'.
 */
export function withPlatformAdmin<T = any>(
  handler: (
    req: NextRequest,
    session: SessionPayload,
    ctx: T,
  ) => Promise<NextResponse> | NextResponse,
) {
  return async (req: NextRequest, rawCtx: any) => {
    const ctx = await resolveRouteContext(rawCtx as T);
    if (!getSessionFromRequest(req))
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    // The Super Admin flag is read from the database: a revoked access stops at once.
    const session = await getVerifiedSessionFromRequest(req);
    if (!session) return NextResponse.json(SESSION_ENDED, { status: 401 });
    if (session.globalRole !== "platform_admin") {
      return NextResponse.json(
        { error: "Acesso restrito ao Super Admin da plataforma." },
        { status: 403 },
      );
    }
    if (!stagingOperationApiPermitted(process.env, session.tenantId, req.method, req.nextUrl.pathname)) {
      return NextResponse.json({error:'Operação em homologação isolada.',code:'OPERATION_PERIMETER'}, {status:403,headers:{'Cache-Control':'no-store'}});
    }
    return handler(req, session, ctx);
  };
}

export async function loadUserSession(
  userId: string,
  tenantId: string,
): Promise<SessionPayload | null> {
  const tu = await prisma.tenantUser.findFirst({
    where: { userId, tenantId, status: "active" },
    include: { user: true, tenant: true },
  });
  if (!tu) return null;
  return {
    userId: tu.userId,
    tenantId: tu.tenantId,
    role: tu.role,
    email: tu.user.email,
    name: tu.user.name,
    tenantSlug: tu.tenant.slug,
    globalRole: tu.user.globalRole || null,
  };
}
