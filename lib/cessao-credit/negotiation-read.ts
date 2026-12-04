import type { Prisma } from '@prisma/client';
import { can, getLeadScopeForRole } from '../rbac';
import { isDisposableOperationDb } from '../operation-access/qa-read-policy';
import type { ScopeIdentity } from '../operation-access/stored-scope';
import { CESSAO_PROVIDER, CESSAO_AUTH } from './config-policy';
import { CESSAO_PIPELINE_NAME } from './binding-policy';
import { negotiationSnapshot, type NegotiationSheet } from './negotiation-projection';

/** Read-only synthetic fixture service. Caller uses verified session and one repeatable-read transaction. */
export async function readNegotiationSheet(tx:Prisma.TransactionClient,actor:ScopeIdentity,leadId:string):Promise<NegotiationSheet|null>{
  if(process.env.CI!=='true'||process.env.VERCEL==='1'||process.env.VERCEL_ENV||
     !isDisposableOperationDb(process.env.DATABASE_URL)||!isDisposableOperationDb(process.env.DIRECT_URL))return null;
  if(!actor.tenantId||!actor.userId||!can(actor.role,'LEADS_VIEW')||
     !['owner','agent'].includes(actor.role)||!(/^[A-Za-z0-9_-]{1,128}$/.test(leadId)))return null;
  const tenantId=actor.tenantId;
  const [tenant,member,draft]=await Promise.all([
    tx.tenant.findUnique({where:{id:tenantId},select:{slug:true,status:true}}),
    tx.tenantUser.findUnique({where:{tenantId_userId:{tenantId,userId:actor.userId}},
      select:{id:true,status:true,role:true,operationRestriction:{select:{grants:{where:{revokedAt:null},select:{pipelineId:true}}}}}}),
    tx.cessaoBindingDraft.findUnique({where:{tenantId},select:{connectionId:true,membershipId:true,whatsappConnectionId:true}}),
  ]);
  if(!tenant||tenant.status!=='active'||!/^cc03-qa-[a-z0-9-]+$/.test(tenant.slug)||!member||
     member.status!=='active'||member.role!==actor.role||!draft)return null;
  const [connection,binding,legacy]=await Promise.all([
    tx.universalConnection.findFirst({where:{id:draft.connectionId,tenantId,providerId:CESSAO_PROVIDER,authMethod:CESSAO_AUTH,enabled:false,revokedAt:null},select:{id:true}}),
    tx.reservedOperation.findUnique({where:{tenantId_whatsappConnectionId:{tenantId,whatsappConnectionId:draft.whatsappConnectionId}},
      select:{pipelineId:true,config:{select:{enabled:true}},pipeline:{select:{name:true,isArchived:true,isDefault:true}},whatsapp:{select:{status:true,revokedAt:true}}}}),
    tx.tenantWhatsAppConnection.findFirst({where:{tenantId,status:'connected',revokedAt:null},orderBy:[{connectedAt:'asc'},{id:'asc'}],select:{id:true}}),
  ]);
  if(!connection||!binding||!binding.config.enabled||binding.pipeline.name!==CESSAO_PIPELINE_NAME||
     binding.pipeline.isArchived||binding.pipeline.isDefault||binding.whatsapp.status!=='connected'||
     binding.whatsapp.revokedAt!==null||!legacy||legacy.id===draft.whatsappConnectionId)return null;
  if(actor.role==='owner'){
    if(member.operationRestriction!==null)return null;
  }else{
    const grants=member.operationRestriction?.grants;
    if(member.id!==draft.membershipId||grants?.length!==1||grants[0]?.pipelineId!==binding.pipelineId)return null;
  }
  const lead=await tx.lead.findFirst({where:{AND:[
    {id:leadId,tenantId,pipelineId:binding.pipelineId,source:'cessao_credit_qa',
     stage:{pipelineId:binding.pipelineId,isArchived:false}},
    getLeadScopeForRole(actor),
  ]},select:{id:true,status:true,stage:{select:{name:true}}}});
  if(!lead)return null;
  const link=await tx.cessaoCaseLead.findUnique({where:{tenantId_leadId:{tenantId,leadId}},
    select:{connectionId:true,caseSnapshot:{select:{revision:true,sourceUpdatedAt:true,snapshot:true}}}});
  if(!link||link.connectionId!==connection.id)return null;
  const source=link.caseSnapshot;
  const financial=negotiationSnapshot(source.snapshot);
  if(!financial||source.revision<0n||!Number.isFinite(Date.parse(source.sourceUpdatedAt)))return null;
  if(lead.status!=='open'&&lead.status!=='won'&&lead.status!=='lost')return null;
  return {leadId:lead.id,stageName:lead.stage.name,localStatus:lead.status,
    sourceRevision:source.revision.toString(),sourceUpdatedAt:source.sourceUpdatedAt,financial,
    currency:'BRL',qaProjection:true,contractSignature:'unverified',recognizedRevenueCents:null,selectedAmountCents:null};
}
