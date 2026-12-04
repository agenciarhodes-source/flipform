import { dedicatedCessaoDeployment, dedicatedCessaoDatabaseAllowed } from './staging-target';
type Env = Readonly<Record<string,string|undefined>>;
export const CESSAO_HOSTED_DIAGNOSTIC='/api/operation-access/staging/diagnostic';
export function hostedDiagnosticAllowed(env:Env,now=Date.now()):boolean{
  const expiry=Date.parse(env.CESSAO_DIAGNOSTIC_EXPIRES_AT||'');
  return dedicatedCessaoDeployment(env)&&dedicatedCessaoDatabaseAllowed(env)&&
    env.CESSAO_STAGING_HTTP_QUARANTINE==='1'&&env.PR629_BLOCK_EXTERNAL_EGRESS==='true'&&
    env.CESSAO_DIAGNOSTIC_ENABLED==='1'&&/^[a-f0-9]{64}$/.test(env.CESSAO_DIAGNOSTIC_TOKEN_SHA256||'')&&
    Number.isFinite(expiry)&&expiry>now&&expiry-now<=60*60*1000;
}
