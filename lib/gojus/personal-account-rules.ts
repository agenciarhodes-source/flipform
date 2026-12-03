import {createHash} from 'node:crypto';
import {GOJUS_PROVIDER,validatedLogin} from './login-rules';

// Fixed destination supplied by the authorized operator; never a per-user URL.
export const GOJUS_LOGIN_URL='https://sistema.gojus.com.br/user/login';
const id=/^[A-Za-z0-9_-]{1,128}$/;
export type AccountMembership={id:string;tenantId:string;userId:string;role:string;status:string};
export function eligibleGoJusMember(tenantId:string,member:AccountMembership){
  return id.test(tenantId)&&member.tenantId===tenantId&&id.test(member.id)&&id.test(member.userId)&&member.role==='agent'&&member.status==='active';
}
// Reuse the reserved provider (excluded from generic registry operations).
// The private authMethod discriminator is scoped to a membership, not an email.
export function personalAccountScope(tenantId:string,member:AccountMembership){
  if(!eligibleGoJusMember(tenantId,member))throw Error('Unavailable');
  const owner=createHash('sha256').update(JSON.stringify(['gojus-account:v1',tenantId,member.id,member.userId])).digest('hex');
  return {tenantId,providerId:GOJUS_PROVIDER,authMethod:'browser_login:member:'+owner,enabled:false as const,revokedAt:null};
}
export function personalVaultBinding(tenantId:string,member:AccountMembership,connectionId:string){
  const scope=personalAccountScope(tenantId,member);
  return {tenantId,connectionId,providerId:GOJUS_PROVIDER+':'+scope.authMethod};
}
// One tenant-scoped credential exclusively designated for the AI consultation flow.
export function queryAccountScope(tenantId:string){
  if(!id.test(tenantId))throw Error('Unavailable');
  return {tenantId,providerId:GOJUS_PROVIDER,authMethod:'browser_login:ai_query:v1',enabled:false as const,revokedAt:null};
}
export function queryVaultBinding(tenantId:string,connectionId:string){
  const scope=queryAccountScope(tenantId);
  return {tenantId,connectionId,providerId:GOJUS_PROVIDER+':'+scope.authMethod};
}
export function queryAccountMutation(input:unknown){
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  const b=input as Record<string,unknown>;
  if(b.scope!=='ai_query')return null;
  const keys=Object.keys(b).sort().join(',');
  if(b.action==='remove'&&keys==='action,scope')return {action:'remove' as const};
  if(b.action==='save'&&keys==='action,email,password,scope,url'){
    const login=validatedLogin(b,GOJUS_LOGIN_URL);
    if(login)return {action:'save' as const,login};
  }
  return null;
}
export function personalAccountConfig(env:Readonly<Record<string,string|undefined>>){
  return env.VERCEL==='1'&&env.VERCEL_ENV==='production'&&/^flipform-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(env.VERCEL_URL||'')&&
    env.GOJUS_PERSONAL_ACCOUNTS_ENABLED==='1'&&env.FLIP_BROWSER_QA_ENABLED==='0'&&env.GOJUS_LOGIN_CONFIG_ENABLED==='0'&&env.GOJUS_LOGIN_TEST_ENABLED==='0'&&env.GOJUS_PILOT_FIXTURE_ENABLED==='0';
}
// Production allows credential management only, for exactly one explicitly approved tenant.
export function personalProductionConfig(env:Readonly<Record<string,string|undefined>>,tenantId:string){
  return env.VERCEL==='1'&&env.VERCEL_ENV==='production'&&/^flipform-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(env.VERCEL_URL||'')&&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(tenantId)&&env.GOJUS_PERSONAL_ACCOUNTS_PRODUCTION_TENANT_ID===tenantId&&
    env.GOJUS_PERSONAL_ACCOUNTS_PRODUCTION_ENABLED==='1'&&env.GOJUS_PERSONAL_ACCOUNTS_ENABLED!=='1'&&env.FLIP_BROWSER_QA_ENABLED==='0'&&env.GOJUS_LOGIN_CONFIG_ENABLED==='0'&&env.GOJUS_LOGIN_TEST_ENABLED==='0'&&env.GOJUS_PILOT_FIXTURE_ENABLED==='0';
}
export function personalAccountEntitlement(env:Readonly<Record<string,string|undefined>>,tenantId:string){
  if(personalAccountConfig(env))return 'gojus_robot' as const;
  if(personalProductionConfig(env,tenantId))return 'gojus_personal_accounts' as const;
  return null;
}
export function accountMutation(input:unknown){
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  const b=input as Record<string,unknown>;
  if(typeof b.memberId!=='string'||!id.test(b.memberId))return null;
  const keys=Object.keys(b).sort().join(',');
  if(b.action==='remove'&&keys==='action,memberId')return {action:'remove' as const,memberId:b.memberId};
  if(b.action==='save'&&keys==='action,email,memberId,password,url'){
    const login=validatedLogin(b,GOJUS_LOGIN_URL);
    if(login)return {action:'save' as const,memberId:b.memberId,login};
  }
  return null;
}
// A future runner must resolve responsibility from server records, not input.
export function assignedGoJusMember(tenantId:string,lead:{tenantId:string;assignedTo:string|null},conversation:{tenantId:string;assignedTo:string|null},member:AccountMembership|null){
  if(lead.tenantId!==tenantId||conversation.tenantId!==tenantId||!lead.assignedTo||!member||!eligibleGoJusMember(tenantId,member)||member.userId!==lead.assignedTo)return null;
  if(conversation.assignedTo&&conversation.assignedTo!==lead.assignedTo)return null;
  return member.id;
}
