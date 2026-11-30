import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { getClientIp, rateLimit } from '@/lib/rate-limit';
import { encryptIntegrationSecret } from '@/lib/tracking/crypto';
import { verifyMetaOAuthStateForPurpose } from '@/lib/meta/oauth-state';
import { META_INSTAGRAM_ONBOARDING_PURPOSE } from '@/lib/meta/onboarding';
import {
  exchangeInstagramAuthorizationCode,
  exchangeInstagramLongLivedToken,
  INSTAGRAM_WEBHOOK_FIELDS,
  subscribeInstagramWebhooks,
  validateInstagramProfessionalAccount,
} from '@/lib/meta/instagram';
import {
  getInstagramOAuthRedirectUri,
  getPlatformInstagramLoginCredentials,
} from '@/lib/meta/instagram-platform';
import { persistInstagramConnection } from '@/lib/meta/instagram-connection';
import { isInstagramRuntimeReady } from '@/lib/meta/instagram-runtime-readiness';
import {
  INSTAGRAM_OAUTH_STATE_COOKIE,
  INSTAGRAM_OAUTH_STATE_COOKIE_PATH,
} from '@/lib/meta/instagram-state';
import { safeProviderCode, type InstagramConnectStage } from '@/lib/meta/instagram-connect-stages';
import { prisma } from '@/lib/prisma';
import type { SessionPayload } from '@/lib/auth';

function appBaseUrl() {
  return (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
}

function redirect(result: 'connected' | 'cancelled' | 'permissions' | 'conflict' | 'error', stage?: InstagramConnectStage, code?: string | null) {
  const url = new URL(`/integrations?app=instagram&instagram=${result}`, appBaseUrl());
  // Where it stopped and Meta's numeric code, so the screen says what to fix (never a token or message).
  if (stage) url.searchParams.set('stage', stage);
  if (code) url.searchParams.set('code', code);
  return NextResponse.redirect(url);
}

/**
 * Keeps where a connection attempt stopped in the company's audit history, so the platform can see
 * the cause even when the message on screen was missed. Only the stage and Meta's numeric code:
 * never a token, secret or text from Meta.
 */
async function recordFailure(session: SessionPayload, details: {
  result: string;
  stage: string | null;
  providerCode?: string | null;
  httpStatus?: unknown;
  errorType?: string;
}) {
  if (!session.tenantId) return;
  await prisma.auditLog.create({
    data: {
      tenantId: session.tenantId,
      userId: session.userId,
      entityType: 'tenant_instagram_connection',
      entityId: session.tenantId,
      action: 'INSTAGRAM_CONNECTION_FAILED',
      metadata: {
        result: details.result,
        stage: details.stage,
        providerCode: details.providerCode || null,
        httpStatus: typeof details.httpStatus === 'number' ? details.httpStatus : null,
        errorType: details.errorType || null,
      },
    },
  }).catch(() => undefined);
}

function clearState(response: NextResponse) {
  response.cookies.set(INSTAGRAM_OAUTH_STATE_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: INSTAGRAM_OAUTH_STATE_COOKIE_PATH,
    maxAge: 0,
  });
  return response;
}

export const GET = withAuth(async (req: NextRequest, session) => {
  if (!can(session.role, 'INTEGRATIONS_EDIT')) {
    await recordFailure(session, { result: 'error', stage: 'role' });
    return clearState(redirect('error'));
  }

  const state = req.nextUrl.searchParams.get('state');
  const validState = verifyMetaOAuthStateForPurpose(
    req.cookies.get(INSTAGRAM_OAUTH_STATE_COOKIE)?.value,
    state,
    session.tenantId,
    session.userId,
    META_INSTAGRAM_ONBOARDING_PURPOSE,
  );
  if (!validState) {
    await recordFailure(session, { result: 'error', stage: 'state' });
    return clearState(redirect('error', 'state'));
  }

  const rl = await rateLimit({
    key: `instagram-business-login-callback:${session.tenantId}:${session.userId}:${getClientIp(req)}`,
    limit: 20,
    windowMs: 10 * 60_000,
  });
  if (!rl.allowed) return clearState(redirect('error', 'rate_limit'));

  if (req.nextUrl.searchParams.has('error')) {
    const denied = req.nextUrl.searchParams.get('error') === 'access_denied'
      || req.nextUrl.searchParams.get('error_reason') === 'user_denied';
    await recordFailure(session, { result: denied ? 'cancelled' : 'error', stage: 'authorization' });
    return clearState(redirect(denied ? 'cancelled' : 'error'));
  }

  const code = req.nextUrl.searchParams.get('code');
  if (!code) {
    await recordFailure(session, { result: 'error', stage: 'no_code' });
    return clearState(redirect('error', 'no_code'));
  }

  let stage: InstagramConnectStage = 'not_ready';
  try {
    const [credentials, runtimeReady] = await Promise.all([
      getPlatformInstagramLoginCredentials(),
      isInstagramRuntimeReady(),
    ]);
    if (!credentials || !runtimeReady) {
      await recordFailure(session, { result: 'error', stage: 'not_ready' });
      return clearState(redirect('error', 'not_ready'));
    }

    stage = 'authorization_code_exchange';
    const shortLived = await exchangeInstagramAuthorizationCode({
      appId: credentials.appId,
      appSecret: credentials.appSecret,
      redirectUri: getInstagramOAuthRedirectUri(),
      code,
    });
    stage = 'long_lived_token_exchange';
    const longLived = await exchangeInstagramLongLivedToken({
      appSecret: credentials.appSecret,
      accessToken: shortLived.accessToken,
    });
    stage = 'profile_validation';
    const account = await validateInstagramProfessionalAccount({ accessToken: longLived.accessToken });

    // The code exchange may return either the professional or the app-scoped ID of the same person.
    stage = 'account_match';
    if (shortLived.instagramUserId
      && shortLived.instagramUserId !== account.instagramUserId
      && shortLived.instagramUserId !== account.appScopedId) {
      throw new Error('Instagram OAuth user does not match validated professional account');
    }

    stage = 'webhook_subscription';
    await subscribeInstagramWebhooks({
      instagramUserId: account.instagramUserId,
      accessToken: longLived.accessToken,
    });

    const tokenExpiresAt = longLived.expiresInSeconds
      ? new Date(Date.now() + longLived.expiresInSeconds * 1000)
      : null;

    stage = 'save';
    await persistInstagramConnection({
      tenantId: session.tenantId,
      instagramUserId: account.instagramUserId,
      username: account.username,
      accessTokenEncrypted: encryptIntegrationSecret(longLived.accessToken),
      tokenExpiresAt,
      connectedById: session.userId,
      webhookFields: INSTAGRAM_WEBHOOK_FIELDS,
    });

    console.info('Instagram Business Login connected', {
      tenantId: session.tenantId,
      instagramUserId: account.instagramUserId,
      username: account.username,
      onboardingPurpose: META_INSTAGRAM_ONBOARDING_PURPOSE,
      webhookFields: INSTAGRAM_WEBHOOK_FIELDS,
      hasExpiration: Boolean(tokenExpiresAt),
    });
    return clearState(redirect('connected'));
  } catch (error) {
    const conflict = error instanceof Error && error.message === 'INSTAGRAM_ACCOUNT_BOUND_TO_OTHER_TENANT';
    const permissions = error instanceof Error && (
      error.message.includes('messaging_permission_validation')
      || error.message.includes('webhook_subscription')
    );
    // The messaging check runs inside the profile validation.
    if (error instanceof Error && error.message.includes('messaging_permission_validation')) stage = 'messaging_permission_validation';
    const providerCode = safeProviderCode((error as { providerCode?: unknown } | null)?.providerCode);
    console.error('Instagram Business Login callback failed', {
      tenantId: session.tenantId,
      onboardingPurpose: META_INSTAGRAM_ONBOARDING_PURPOSE,
      operation: 'callback',
      stage,
      httpStatus: (error as { status?: unknown } | null)?.status ?? null,
      providerCode,
      errorType: error instanceof Error ? error.name : 'unknown',
      conflict,
      permissions,
    });
    const result = conflict ? 'conflict' : permissions ? 'permissions' : 'error';
    await recordFailure(session, {
      result,
      stage,
      providerCode,
      httpStatus: (error as { status?: unknown } | null)?.status,
      errorType: error instanceof Error ? error.name : 'unknown',
    });
    return clearState(redirect(result, conflict ? undefined : stage, providerCode));
  }
});
