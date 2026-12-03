import 'server-only';
import {Prisma} from '@prisma/client';
import {prisma} from '@/lib/prisma';
import type {SessionPayload} from '@/lib/auth';
import {getWorkspace360Access} from '@/lib/workspace-360/access';
import {cessaoConfigVisible} from './config-vault';
import {connectionWhere,CESSAO_FEATURE} from './config-policy';
import {bindingDraftAllowed,parseBindingDraft,eligibleDraftNumber,CESSAO_PIPELINE_NAME} from './binding-policy';

async function authorized(actor:SessionPayload){
  return bindingDraftAllowed(process.env,actor.tenantId)&&await cessaoConfigVisible(actor)&&
    (await getWorkspace360Access(actor)).universal;
}
async function options(tx:Prisma.TransactionClient,tenantId:string){
  const [members,numbers,existing]=await Promise.all([
    tx.tenantUser.findMany({where:{tenantId,role:'agent',status:'active'},select:{id:true,userId:true,user:{select:{name:true}}},orderBy:{id:'asc'},take:501}),
    tx.tenantWhatsAppConnection.findMany({where:{tenantId,status:'connected',revokedAt:null},select:{id:true,label:true,displayPhoneNumber:true},orderBy:[{connectedAt:'asc'},{id:'asc'}],take:101}),
    tx.pipeline.count({where:{tenantId,name:{equals:CESSAO_PIPELINE_NAME,mode:'insensitive'}}}),
  ]);
  if(members.length>500||numbers.length>100)throw Error('Unavailable');
  const used=await tx.conversation.groupBy({by:['whatsappConnectionId'],where:{tenantId,whatsappConnectionId:{in:numbers.map(n=>n.id)}},_count:{_all:true}});
  const leadOwners=await tx.lead.groupBy({by:['assignedTo'],where:{tenantId,assignedTo:{in:members.map(m=>m.userId)}},_count:{_all:true}});
  const chatOwners=await tx.conversation.groupBy({by:['assignedTo'],where:{tenantId,assignedTo:{in:members.map(m=>m.userId)}},_count:{_all:true}});
  const reserved=await tx.reservedOperation.findMany({where:{tenantId},select:{whatsappConnectionId:true}});
  const restricted=await tx.operationMemberRestriction.findMany({where:{tenantId},select:{membershipId:true}});
  const legacy=numbers[0]?.id??null;
  return {
    pipelineConflict:existing>0,
    members:members.map(m=>({id:m.id,name:m.user.name,eligible:!restricted.some(r=>r.membershipId===m.id)&&!leadOwners.some(r=>r.assignedTo===m.userId)&&!chatOwners.some(r=>r.assignedTo===m.userId)})),
    numbers:numbers.map(n=>({id:n.id,name:n.label||n.displayPhoneNumber||'WhatsApp',eligible:eligibleDraftNumber(n.id,legacy,used.find(r=>r.whatsappConnectionId===n.id)?._count._all??0)&&!reserved.some(r=>r.whatsappConnectionId===n.id)})),
  };
}
const select={membershipId:true,whatsappConnectionId:true,revision:true} as const;
export async function readBindingDraft(actor:SessionPayload){
  if(!await authorized(actor))return null;
  // Missing rehearsal DDL is an unavailable feature, not permission to proceed.
  try{return await prisma.$transaction(async tx=>{
    const draft=await tx.cessaoBindingDraft.findUnique({where:{tenantId:actor.tenantId},select});
    return {...await options(tx,actor.tenantId),draft};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});}catch{return null;}
}
export async function saveBindingDraft(actor:SessionPayload,input:unknown){
  if(!await authorized(actor))throw Error('Unavailable');
  const parsed=parseBindingDraft(input);if(!parsed)throw Error('Invalid');
  await prisma.$transaction(async tx=>{
    const tenantId=actor.tenantId;
    const locked=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenants WHERE id=${tenantId} FOR UPDATE`;
    if(locked.length!==1)throw Error('Unavailable');
    const now=new Date();
    const [member,grant,draft]=await Promise.all([
      tx.tenantUser.findFirst({where:{tenantId,userId:actor.userId,status:'active'},select:{id:true}}),
      tx.tenantEntitlementGrant.findFirst({where:{tenantId,feature:CESSAO_FEATURE,enabled:true,revokedAt:null,startsAt:{lte:now},expiresAt:{gt:now}},select:{approvedBy:true,reason:true}}),
      tx.cessaoBindingDraft.findUnique({where:{tenantId},select}),
    ]);
    if(!member||!grant?.approvedBy.trim()||!grant.reason.trim()||(draft?.revision??0)!==parsed.expectedRevision)throw Error('Unavailable');
    if(parsed.action==='clear'){
      await tx.cessaoBindingDraft.delete({where:{tenantId}});
      return;
    }
    const connections=await tx.universalConnection.findMany({where:connectionWhere(tenantId),select:{id:true,credential:{select:{keyId:true}}},take:2});
    if(connections.length!==1||!connections[0]?.credential)throw Error('Unavailable');
    const opts=await options(tx,tenantId);
    if(opts.pipelineConflict||!opts.members.some(m=>m.id===parsed.membershipId&&m.eligible)||!opts.numbers.some(n=>n.id===parsed.whatsappConnectionId&&n.eligible))throw Error('Unavailable');
    const data={connectionId:connections[0].id,membershipId:parsed.membershipId,whatsappConnectionId:parsed.whatsappConnectionId,revision:parsed.expectedRevision+1,updatedBy:actor.userId};
    await tx.cessaoBindingDraft.upsert({where:{tenantId},create:{tenantId,...data},update:data});
    await tx.universalConnectionAudit.create({data:{tenantId,connectionId:connections[0].id,actorUserId:actor.userId,action:'cessao.binding.draft.saved'}});
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  return readBindingDraft(actor);
}
