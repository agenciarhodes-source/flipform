import 'server-only';
import {Prisma} from '@prisma/client';
import {prisma} from '@/lib/prisma';
import {tenantHasFeature} from '@/lib/billing/tenant-features';
import {verifySavedQueryEnvelope} from './query-credential-integrity';
import {currentVaultKey,sealCredential} from '@/lib/universal-connectors/vault';
import {GOJUS_LOGIN_URL,personalAccountConfig,personalProductionConfig,personalAccountEntitlement,personalAccountScope,personalVaultBinding,accountMutation,queryAccountScope,queryVaultBinding,queryAccountMutation,type AccountMembership} from './personal-account-rules';
type Actor={tenantId:string;userId:string;role:string};
const serializable={isolationLevel:Prisma.TransactionIsolationLevel.Serializable} as const;
export async function personalAccountsAuthorized(actor:Actor){
  const feature=personalAccountEntitlement(process.env,actor.tenantId);
  return actor.role==='developer'&&!!actor.userId&&!!feature&&await tenantHasFeature(actor.tenantId,feature);
}
async function assertAccess(actor:Actor){
  if(!await personalAccountsAuthorized(actor))throw Error('Unavailable');
}
function accountVaultKey(actor:Actor){
  if(personalAccountConfig(process.env))return currentVaultKey();
  if(!personalProductionConfig(process.env,actor.tenantId))throw Error('Unavailable');
  return currentVaultKey({
    UNIVERSAL_CONNECT_VAULT_KEY:process.env.GOJUS_PRODUCTION_VAULT_KEY,
    UNIVERSAL_CONNECT_VAULT_KEY_ID:process.env.GOJUS_PRODUCTION_VAULT_KEY_ID
  });
}
export async function lifecycleGuardInstalled(db:Pick<Prisma.TransactionClient,'$queryRaw'>){
  const rows=await db.$queryRaw<Array<{installed:boolean}>>`
    SELECT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger t
      JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
      JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE t.tgrelid='public.tenant_users'::regclass
        AND t.tgname='gojus_personal_credential_membership_guard'
        AND t.tgenabled IN ('O','A') AND NOT t.tgisinternal
        AND p.proname='revoke_gojus_personal_credential_on_membership_change'
        AND n.nspname='public'
    ) AS installed`;
  return rows[0]?.installed===true;
}
async function available(actor:Actor){
  try{
    accountVaultKey(actor);
    // The old synthetic staging test remains usable; production requires lifecycle DDL.
    return !personalProductionConfig(process.env,actor.tenantId)||await lifecycleGuardInstalled(prisma);
  }catch{return false;}
}
export async function personalAccountsView(actor:Actor){
  await assertAccess(actor);
  const members=await prisma.tenantUser.findMany({where:{tenantId:actor.tenantId,role:'agent',status:'active'},select:{id:true,tenantId:true,userId:true,role:true,status:true,user:{select:{name:true}}},orderBy:{id:'asc'},take:501});
  if(members.length>500)throw Error('Unavailable');
  const scopes=members.map(m=>personalAccountScope(actor.tenantId,m));
  const rows=await prisma.universalConnection.findMany({where:{tenantId:actor.tenantId,providerId:'gojus_browser',enabled:false,revokedAt:null,authMethod:{in:[...scopes.map(s=>s.authMethod),queryAccountScope(actor.tenantId).authMethod]}},select:{authMethod:true,credential:{select:{updatedAt:true}}}});
  function state(authMethod:string){
    const found=rows.filter(r=>r.authMethod===authMethod);
    const credential=found.length===1?found[0]!.credential:null;
    return {saved:!!credential,status:found.length>1?'conflict':credential?'saved':'not_configured',updatedAt:credential?.updatedAt.toISOString()||null};
  }
  return {available:await available(actor),url:GOJUS_LOGIN_URL,testAvailable:false,
    queryAccount:{name:'Helena e Camila — Consultas',...state(queryAccountScope(actor.tenantId).authMethod)},
    accounts:members.map((m,i)=>({memberId:m.id,name:m.user.name,...state(scopes[i]!.authMethod)}))};
}
export async function mutatePersonalAccount(actor:Actor,input:unknown){
  await assertAccess(actor);
  const parsed=accountMutation(input);
  const mutation=parsed??queryAccountMutation(input);
  if(!mutation||!await available(actor))throw Error('Unavailable');
  await prisma.$transaction(async tx=>{
    if(personalProductionConfig(process.env,actor.tenantId)){
      if(!await lifecycleGuardInstalled(tx))throw Error('Unavailable');
      const now=new Date();
      const grant=await tx.tenantEntitlementGrant.findFirst({where:{tenantId:actor.tenantId,feature:'gojus_personal_accounts',enabled:true,revokedAt:null,startsAt:{lte:now},expiresAt:{gt:now}},select:{approvedBy:true,reason:true}});
      if(!grant?.approvedBy.trim()||!grant.reason.trim())throw Error('Unavailable');
    }
    let member:AccountMembership|null=null;
    if(parsed){
      // Serialize changes to a given membership, including concurrent first saves.
      const locked=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenant_users WHERE tenant_id=${actor.tenantId} AND id=${parsed.memberId} FOR UPDATE`;
      if(locked.length!==1)throw Error('Unavailable');
      member=await tx.tenantUser.findFirst({where:{id:parsed.memberId,tenantId:actor.tenantId,role:'agent',status:'active'},select:{id:true,tenantId:true,userId:true,role:true,status:true}});
      if(!member)throw Error('Unavailable');
    }else{
      // Shared AI slot is scoped to the tenant, never a synthetic membership.
      const locked=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenants WHERE id=${actor.tenantId} FOR UPDATE`;
      if(locked.length!==1)throw Error('Unavailable');
    }
    const where=member?personalAccountScope(actor.tenantId,member):queryAccountScope(actor.tenantId);
    const auditPrefix=member?'gojus.personal_credential.':'gojus.ai_query_credential.';
    const rows=await tx.universalConnection.findMany({where,select:{id:true},take:2});
    if(rows.length>1)throw Error('Unavailable');
    if(mutation.action==='remove'){
      if(rows.length!==1)throw Error('Unavailable');
      const id=rows[0]!.id;
      const result=await tx.universalConnection.updateMany({where:{...where,id},data:{revokedAt:new Date(),enabled:false}});
      if(result.count!==1)throw Error('Unavailable');
      await tx.universalConnectionCredential.deleteMany({where:{tenantId:actor.tenantId,connectionId:id}});
      await tx.universalConnectionAudit.create({data:{tenantId:actor.tenantId,connectionId:id,actorUserId:actor.userId,action:auditPrefix+'revoked'}});
      return;
    }
    const row=rows[0]||await tx.universalConnection.create({data:{tenantId:where.tenantId,providerId:where.providerId,authMethod:where.authMethod,enabled:false},select:{id:true}});
    const envelope=sealCredential(JSON.stringify(mutation.login),member?personalVaultBinding(actor.tenantId,member,row.id):queryVaultBinding(actor.tenantId,row.id),accountVaultKey(actor));
    await tx.universalConnectionCredential.upsert({where:{tenantId_connectionId:{tenantId:actor.tenantId,connectionId:row.id}},create:{tenantId:actor.tenantId,connectionId:row.id,...envelope},update:envelope});
    await tx.universalConnectionAudit.create({data:{tenantId:actor.tenantId,connectionId:row.id,actorUserId:actor.userId,action:auditPrefix+'saved'}});
  },serializable);
  return personalAccountsView(actor);
}

// Read and validate only the currently authorized query slot, with no external I/O.
export async function verifyQueryCredential(actor:Actor):Promise<boolean>{
  await assertAccess(actor);
  if(!await available(actor))return false;
  return prisma.$transaction(async tx=>{
    const locked=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenants WHERE id=${actor.tenantId} AND status='active' FOR UPDATE`;
    if(locked.length!==1)return false;
    const feature=personalAccountEntitlement(process.env,actor.tenantId);
    if(!feature)return false;
    const now=new Date();
    const grant=await tx.tenantEntitlementGrant.findFirst({where:{tenantId:actor.tenantId,feature,enabled:true,revokedAt:null,startsAt:{lte:now},expiresAt:{gt:now},approvedBy:{not:''},reason:{not:''}},select:{approvedBy:true,reason:true}});
    if(!grant?.approvedBy.trim()||!grant.reason.trim())return false;
    if(personalProductionConfig(process.env,actor.tenantId)&&!await lifecycleGuardInstalled(tx))return false;
    const rows=await tx.universalConnection.findMany({where:queryAccountScope(actor.tenantId),select:{id:true,credential:{select:{keyId:true,ciphertext:true}}},take:2});
    if(rows.length!==1||!rows[0]?.credential)return false;
    const row=rows[0];
    const ok=verifySavedQueryEnvelope(actor.tenantId,row.id,row.credential!,accountVaultKey(actor));
    await tx.universalConnectionAudit.create({data:{tenantId:actor.tenantId,connectionId:row.id,actorUserId:actor.userId,action:ok?'gojus.ai_query_credential.integrity_verified':'gojus.ai_query_credential.integrity_failed'}});
    return ok;
  },serializable);
}
