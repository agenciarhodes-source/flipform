import { Prisma, type PrismaClient } from '@prisma/client';
import { isDisposableOperationDb } from '../operation-access/qa-read-policy';
import type { ScopeIdentity } from '../operation-access/stored-scope';
import { CESSAO_PROVIDER, CESSAO_AUTH } from './config-policy';
import { CESSAO_PIPELINE_NAME, CESSAO_STAGES, eligibleDraftNumber } from './binding-policy';

function assertLocal(){
  if(process.env.CI!=='true'||process.env.VERCEL==='1'||process.env.VERCEL_ENV||
     !isDisposableOperationDb(process.env.DATABASE_URL)||!isDisposableOperationDb(process.env.DIRECT_URL))
    throw Error('CESSAO_LOCAL_ONLY');
}
const reject=()=>{throw Error('CESSAO_PROVISION_CONFLICT');};

/**
 * Synthetic-only provisioner. No route, scheduler or production caller.
 * Actor must come from the fixture; a future live caller needs verified session,
 * explicit approval, complete authorization perimeter and migration approval.
 */
export async function provisionSyntheticOperation(db:PrismaClient,actor:ScopeIdentity,expectedRevision:number){
  assertLocal();
  if(actor.role!=='owner'||!actor.tenantId||!actor.userId||
     !Number.isSafeInteger(expectedRevision)||expectedRevision<1)reject();
  const tenantId=actor.tenantId;
  return db.$transaction(async tx=>{
    assertLocal();
    const locked=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenants WHERE id=${tenantId} FOR UPDATE`;
    if(locked.length!==1)reject();
    const [tenant,owner,draft,config,existing]=await Promise.all([
      tx.tenant.findUnique({where:{id:tenantId},select:{slug:true,status:true}}),
      tx.tenantUser.findUnique({where:{tenantId_userId:{tenantId,userId:actor.userId}},
        select:{role:true,status:true,operationRestriction:{select:{membershipId:true}}}}),
      tx.cessaoBindingDraft.findUnique({where:{tenantId}}),
      tx.operationAccessConfig.findUnique({where:{tenantId},select:{tenantId:true}}),
      tx.pipeline.count({where:{tenantId,name:{equals:CESSAO_PIPELINE_NAME,mode:'insensitive'}}}),
    ]);
    if(!tenant||tenant.status!=='active'||!/^cc03-qa-[a-z0-9-]+$/.test(tenant.slug)||
       !owner||owner.role!=='owner'||owner.status!=='active'||owner.operationRestriction!==null||
       config||existing)reject();
    if(!draft||draft.revision!==expectedRevision)throw Error('CESSAO_DRAFT_REVISION');
    const [connection,member,number,legacy]=await Promise.all([
      tx.universalConnection.findFirst({where:{tenantId,id:draft.connectionId,providerId:CESSAO_PROVIDER,
        authMethod:CESSAO_AUTH,enabled:false,revokedAt:null},select:{id:true}}),
      tx.tenantUser.findFirst({where:{tenantId,id:draft.membershipId,role:'agent',status:'active'},
        select:{id:true,userId:true,operationRestriction:{select:{membershipId:true}}}}),
      tx.tenantWhatsAppConnection.findFirst({where:{tenantId,id:draft.whatsappConnectionId,status:'connected',revokedAt:null},
        select:{id:true}}),
      tx.tenantWhatsAppConnection.findFirst({where:{tenantId,status:'connected',revokedAt:null},
        orderBy:[{connectedAt:'asc'},{id:'asc'}],select:{id:true}}),
    ]);
    if(!connection||!member||member.operationRestriction!==null||!number||!legacy||
       !eligibleDraftNumber(number.id,legacy.id,0))throw Error('CESSAO_BINDING_UNAVAILABLE');
    const [leadCount,chatCount,numberCount,marks,settings]=await Promise.all([
      tx.lead.count({where:{tenantId,assignedTo:member.userId}}),
      tx.conversation.count({where:{tenantId,assignedTo:member.userId}}),
      tx.conversation.count({where:{tenantId,whatsappConnectionId:number.id}}),
      tx.whatsAppNumberAccess.count({where:{tenantId,OR:[{userId:member.userId},{connectionId:number.id}]}}),
      tx.tenantWhatsAppSettings.findUnique({where:{tenantId},select:{unassignedViewerUserIds:true}}),
    ]);
    if(leadCount||chatCount||numberCount||marks||settings?.unassignedViewerUserIds.includes(member.userId))
      throw Error('CESSAO_BINDING_OCCUPIED');
    const pipeline=await tx.pipeline.create({data:{tenantId,name:CESSAO_PIPELINE_NAME,isDefault:false,
      stages:{create:CESSAO_STAGES.map((stage,i)=>({name:stage.name,color:stage.color,orderIndex:i}))}},
      include:{stages:{orderBy:{orderIndex:'asc'}}}});
    // Enabled only in this synthetic tenant. External connection remains disabled.
    await tx.operationAccessConfig.create({data:{tenantId,enabled:true}});
    await tx.reservedOperation.create({data:{tenantId,pipelineId:pipeline.id,whatsappConnectionId:number.id}});
    await tx.operationMemberRestriction.create({data:{tenantId,membershipId:member.id}});
    await tx.operationMemberGrant.create({data:{tenantId,membershipId:member.id,pipelineId:pipeline.id}});
    await tx.whatsAppNumberAccess.create({data:{tenantId,connectionId:number.id,userId:member.userId,createdBy:actor.userId}});
    await tx.universalConnectionAudit.create({data:{tenantId,connectionId:connection.id,actorUserId:actor.userId,
      action:'cessao.operation.provisioned.synthetic'}});
    return {pipelineId:pipeline.id,stageIds:pipeline.stages.map(s=>s.id),membershipId:member.id,
      whatsappConnectionId:number.id,qaOnly:true as const};
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,maxWait:5000,timeout:30000});
}
