import 'server-only';
import {openCredential,type VaultEnvelope,type VaultKey} from '@/lib/universal-connectors/vault';
import {GOJUS_LOGIN_URL,queryVaultBinding} from './personal-account-rules';
import {validatedLogin} from './login-rules';

// Local integrity proof only: never return a secret, send network requests or launch a worker.
export function verifySavedQueryEnvelope(tenantId:string,connectionId:string,envelope:VaultEnvelope,key:VaultKey):boolean{
  try{
    const value:unknown=JSON.parse(openCredential(envelope,queryVaultBinding(tenantId,connectionId),key));
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='email,password,url')return false;
    return validatedLogin(value,GOJUS_LOGIN_URL)!==null;
  }catch{return false;}
}
