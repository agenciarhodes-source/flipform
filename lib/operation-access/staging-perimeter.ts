import { stagingConfigAllowed } from '../cessao-credit/config-policy';
type Env = Readonly<Record<string,string|undefined>>;

export const STAGING_OPERATION_READ = '/api/operation-access/staging/read';

/** Explicitly scoped to the existing authorized staging project and one tenant.
 * No production mode. No DB lookup for tenants outside the selected perimeter.
 * This is a transitional quarantine, not comprehensive operational isolation.
 */
export function stagingOperationPerimeterEnabled(env:Env,tenantId:string):boolean{
  return env.CESSAO_OPERATION_PERIMETER_ENABLED==='1'&&stagingConfigAllowed(env,tenantId);
}

export function stagingOperationReadAllowed(env:Env,tenantId:string):boolean{
  return stagingOperationPerimeterEnabled(env,tenantId)&&env.CESSAO_OPERATION_READ_ENABLED==='1';
}

/** All unreviewed session-wrapped routes denied for the selected staging tenant.
 * No exception for owners or developers. Separate read flag is required.
 */
export function stagingOperationApiPermitted(env:Env,tenantId:string,method:string,path:string):boolean{
  if(!stagingOperationPerimeterEnabled(env,tenantId))return true;
  return stagingOperationReadAllowed(env,tenantId)&&method==='GET'&&path===STAGING_OPERATION_READ;
}
