import { stagingConfigAllowed, stagingConfigUiAllowed } from './config-policy';
type Env=Readonly<Record<string,string|undefined>>;
export type ProbeResult='accepted_http'|'rejected'|'scope_denied'|'rate_limited'|'unavailable';
export function probeAllowed(env:Env,tenantId:string){
  return stagingConfigAllowed(env,tenantId)&&env.CESSAO_PROBE_STAGING_ENABLED==='1'&&(env.PR629_BLOCK_EXTERNAL_EGRESS!=='true'||stagingConfigUiAllowed(env));
}
export function probeResult(status:number):ProbeResult{
  if(status===200)return 'accepted_http';
  if(status===401)return 'rejected';
  if(status===403)return 'scope_denied';
  if(status===429)return 'rate_limited';
  return 'unavailable';
}
