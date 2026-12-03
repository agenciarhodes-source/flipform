import { validPartnerKey } from './partner-read-client';

export const CESSAO_PROVIDER = 'cessao_credit_junqueira';
export const CESSAO_AUTH = 'api_key:cessao_draft';
export const CESSAO_FEATURE = 'cessao_credit_config' as const;
type Env = Readonly<Record<string,string|undefined>>;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function stagingConfigAllowed(env: Env, tenantId: string) {
  return uuid.test(tenantId) && env.CESSAO_CONFIG_STAGING_TENANT_ID === tenantId &&
    env.CESSAO_CONFIG_STAGING_ENABLED === '1' && env.VERCEL === '1' &&
    env.VERCEL_ENV === 'production' &&
    /^flipform-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(env.VERCEL_URL || '');
}
export function parseConfigMutation(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const b = value as Record<string,unknown>;
  const keys = Object.keys(b).sort().join(',');
  if (b.action === 'remove' && keys === 'action') return {action:'remove' as const};
  if (b.action === 'save' && keys === 'action,key' && validPartnerKey(b.key)) return {action:'save' as const,key:b.key};
  return null;
}
export function connectionWhere(tenantId: string) {
  return { tenantId, providerId: CESSAO_PROVIDER, authMethod: CESSAO_AUTH, enabled:false as const, revokedAt:null };
}
