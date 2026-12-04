import { CESSAO_QA_TENANT_ID, dedicatedCessaoDeployment, dedicatedCessaoDatabaseAllowed } from './staging-target';
import { validPartnerKey } from './partner-read-client';

export const CESSAO_PROVIDER = 'cessao_credit_junqueira';
export const CESSAO_AUTH = 'api_key:cessao_draft';
export const CESSAO_FEATURE = 'cessao_credit_config' as const;
type Env = Readonly<Record<string,string|undefined>>;
export function stagingConfigAllowed(env: Env, tenantId: string) {
  return tenantId===CESSAO_QA_TENANT_ID&&env.CESSAO_CONFIG_STAGING_TENANT_ID===tenantId&&
    env.CESSAO_CONFIG_STAGING_ENABLED==='1'&&dedicatedCessaoDeployment(env)&&dedicatedCessaoDatabaseAllowed(env);
}
/** Configuration only: no general app, jobs, imports or external egress opt-in. */
export function stagingConfigUiAllowed(env: Env) {
  return stagingConfigAllowed(env,CESSAO_QA_TENANT_ID)&&
    env.CESSAO_STAGING_HTTP_QUARANTINE==='1'&&env.CESSAO_OPERATION_PERIMETER_ENABLED==='1'&&
    env.PR629_BLOCK_EXTERNAL_EGRESS==='true';
}
export const CESSAO_QA_DEVELOPER_EMAIL='cessao-developer@example.invalid';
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
