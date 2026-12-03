import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { tenantHasFeature } from '@/lib/billing/tenant-features';
import { currentVaultKey, sealCredential } from '@/lib/universal-connectors/vault';
import { bindingDraftAllowed } from './binding-policy';
import { probeAllowed } from './probe-policy';
import { CESSAO_PROVIDER, CESSAO_FEATURE, connectionWhere, parseConfigMutation, stagingConfigAllowed } from './config-policy';

type Actor = {tenantId:string;userId:string;role:string;globalRole?:string|null};
export async function cessaoConfigVisible(actor:Actor) {
  return actor.role==='developer' && actor.globalRole!=='platform_admin' && !!actor.userId && !!actor.tenantId &&
    await tenantHasFeature(actor.tenantId, CESSAO_FEATURE);
}
function available(actor:Actor) {
  if(!stagingConfigAllowed(process.env, actor.tenantId)) return false;
  try { currentVaultKey(); return true; } catch { return false; }
}
async function assertAccess(actor:Actor) {
  if(!await cessaoConfigVisible(actor)) throw Error('CESSAO_CONFIG_UNAVAILABLE');
}
export async function readCessaoConfig(actor:Actor) {
  await assertAccess(actor);
  if(!available(actor)) return {available:false,saved:false,conflict:false,updatedAt:null,testAvailable:false,bindingAvailable:false};
  const rows=await prisma.universalConnection.findMany({where:connectionWhere(actor.tenantId),
    select:{credential:{select:{updatedAt:true}}},take:2});
  const credential=rows.length===1?rows[0]?.credential:null;
  return {available:true,saved:!!credential,conflict:rows.length>1,updatedAt:credential?.updatedAt.toISOString()??null,testAvailable:!!credential&&rows.length===1&&probeAllowed(process.env,actor.tenantId),bindingAvailable:bindingDraftAllowed(process.env,actor.tenantId)};
}
export async function mutateCessaoConfig(actor:Actor,input:unknown) {
  await assertAccess(actor);
  const mutation=parseConfigMutation(input);
  if(!mutation || !available(actor)) throw Error('CESSAO_CONFIG_UNAVAILABLE');
  await prisma.$transaction(async tx=>{
    const locked=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenants WHERE id=${actor.tenantId} FOR UPDATE`;
    if(locked.length!==1) throw Error('CESSAO_CONFIG_UNAVAILABLE');
    const now=new Date();
    const [member,grant]=await Promise.all([
      tx.tenantUser.findFirst({where:{tenantId:actor.tenantId,userId:actor.userId,status:'active'},select:{id:true}}),
      tx.tenantEntitlementGrant.findFirst({where:{tenantId:actor.tenantId,feature:CESSAO_FEATURE,enabled:true,revokedAt:null,startsAt:{lte:now},expiresAt:{gt:now}},select:{approvedBy:true,reason:true}})
    ]);
    if(!member || !grant?.approvedBy.trim() || !grant.reason.trim()) throw Error('CESSAO_CONFIG_UNAVAILABLE');
    const where=connectionWhere(actor.tenantId);
    const rows=await tx.universalConnection.findMany({where,select:{id:true},take:2});
    if(rows.length>1) throw Error('CESSAO_CONFIG_CONFLICT');
    if(mutation.action==='remove'){
      if(rows.length!==1) throw Error('CESSAO_CONFIG_UNAVAILABLE');
      const id=rows[0]!.id;
      const result=await tx.universalConnection.updateMany({where:{...where,id},data:{enabled:false,revokedAt:now}});
      if(result.count!==1) throw Error('CESSAO_CONFIG_UNAVAILABLE');
      await tx.universalConnectionCredential.deleteMany({where:{tenantId:actor.tenantId,connectionId:id}});
      await tx.universalConnectionAudit.create({data:{tenantId:actor.tenantId,connectionId:id,actorUserId:actor.userId,action:'cessao.credential.revoked.local'}});
      return;
    }
    const row=rows[0]||await tx.universalConnection.create({data:{...where},select:{id:true}});
    const envelope=sealCredential(mutation.key,{tenantId:actor.tenantId,connectionId:row.id,providerId:CESSAO_PROVIDER},currentVaultKey());
    await tx.universalConnectionCredential.upsert({where:{tenantId_connectionId:{tenantId:actor.tenantId,connectionId:row.id}},create:{tenantId:actor.tenantId,connectionId:row.id,...envelope},update:envelope});
    await tx.universalConnectionAudit.create({data:{tenantId:actor.tenantId,connectionId:row.id,actorUserId:actor.userId,action:'cessao.credential.saved.draft'}});
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  return readCessaoConfig(actor);
}
