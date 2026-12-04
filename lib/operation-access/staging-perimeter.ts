import { CESSAO_HOSTED_DIAGNOSTIC, hostedDiagnosticAllowed } from '../cessao-credit/hosted-diagnostic-policy';
import { CESSAO_QA_TENANT_ID, dedicatedCessaoProject } from '../cessao-credit/staging-target';
import { stagingConfigAllowed, stagingConfigUiAllowed } from '../cessao-credit/config-policy';
type Env = Readonly<Record<string,string|undefined>>;

export const STAGING_CONFIG_PAGE='/cessao-homologacao';
const CONFIG='/api/integrations/cessao-credit/config';
const PROBE='/api/integrations/cessao-credit/test';
const AUTH_POST=new Set(['/api/auth/login','/api/auth/mfa/setup','/api/auth/mfa/enable','/api/auth/mfa/verify','/api/auth/logout']);
function configApiRequest(method:string,path:string){
  return (path===CONFIG&&(method==='GET'||method==='POST'))||(path===PROBE&&method==='POST');
}
export function stagingConfigUiRequestPermitted(env:Env,method:string,path:string):boolean{
  return stagingConfigUiAllowed(env)&&((method==='GET'&&path===STAGING_CONFIG_PAGE)||
    (method==='POST'&&AUTH_POST.has(path))||configApiRequest(method,path));
}

export const STAGING_OPERATION_READ = '/api/operation-access/staging/read';

/** Explicit quarantine of the ENTIRE isolated staging deployment, never production.
 * Independent of session/tenant input so public, cron and callback routes are fenced.
 * A malformed or missing tenant binding must not open the HTTP perimeter.
 */
export function stagingHttpQuarantineEnabled(env:Env):boolean{
  return env.CESSAO_STAGING_HTTP_QUARANTINE==='1'&&env.VERCEL==='1'&&env.VERCEL_ENV==='production'&&dedicatedCessaoProject(env);
}

/** Explicitly scoped to the existing authorized staging project and one tenant. */
export function stagingOperationPerimeterEnabled(env:Env,tenantId:string):boolean{
  return env.CESSAO_OPERATION_PERIMETER_ENABLED==='1'&&stagingConfigAllowed(env,tenantId);
}

export function stagingOperationReadAllowed(env:Env,tenantId:string):boolean{
  return stagingHttpQuarantineEnabled(env)&&stagingOperationPerimeterEnabled(env,tenantId)&&
    env.CESSAO_OPERATION_READ_ENABLED==='1';
}

/** Entry point for the edge middleware, before auth, host rewrites or route dispatch. */
export function stagingHttpRequestPermitted(env:Env,method:string,path:string):boolean{
  if(path===CESSAO_HOSTED_DIAGNOSTIC)return method==='GET'&&hostedDiagnosticAllowed(env);
  if(!stagingHttpQuarantineEnabled(env))return true;
  if(stagingConfigUiRequestPermitted(env,method,path))return true;
  return stagingOperationReadAllowed(env,env.CESSAO_CONFIG_STAGING_TENANT_ID||'')&&
    method==='GET'&&path===STAGING_OPERATION_READ;
}

/** Defense in depth for authenticated wrappers; no exception for other tenants or admins
 * in a deployment explicitly placed in quarantine.
 */
export function stagingOperationApiPermitted(env:Env,tenantId:string,method:string,path:string):boolean{
  if(!stagingHttpQuarantineEnabled(env)&&!stagingOperationPerimeterEnabled(env,tenantId))return true;
  if(stagingConfigUiAllowed(env)&&tenantId===CESSAO_QA_TENANT_ID&&configApiRequest(method,path))return true;
  return stagingOperationReadAllowed(env,tenantId)&&method==='GET'&&path===STAGING_OPERATION_READ;
}
