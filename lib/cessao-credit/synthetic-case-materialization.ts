import type { PrismaClient } from '@prisma/client';
import { isDisposableOperationDb } from '../operation-access/qa-read-policy';
import { CESSAO_PROVIDER, CESSAO_AUTH } from './config-policy';
import { CESSAO_PIPELINE_NAME, CESSAO_STAGES } from './binding-policy';

type SheetKey={tenantId:string;connectionId:string;externalSheetId:string};
const fail=(code:string):never=>{throw Error(code);};
const id=/^[a-zA-Z0-9_-]{1,128}$/;

function assertLocal(){
  if(process.env.CI!=='true'||process.env.VERCEL==='1'||process.env.VERCEL_ENV||
    !isDisposableOperationDb(process.env.DATABASE_URL)||!isDisposableOperationDb(process.env.DIRECT_URL))
    fail('CESSAO_LOCAL_ONLY');
}

/** A synthetic-only initial classification, not a validated supplier status mapping.
 * Explicit false is not treated as rejection until the supplier confirms that meaning.
 * Never infer a contract signature or payment from an offer or payout flag. */
export function classifySyntheticCase(snapshot:unknown):'new'|'review'{
  if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot))return 'review';
  const s=snapshot as Record<string,unknown>;
  return s.accepted===null&&s.payoutCompleted===false&&s.payoutBeforeAssignment!==true&&
    (s.payoutBeforeAssignment===false||s.payoutBeforeAssignment===null)&&s.selectedOffer===null?'new':'review';
}

/** Create only synthetic contact placeholders for new cases. Existing leads are never updated.
 * No API, UI, background job, or real contact information is connected. */
export async function materializeSyntheticCases(db:PrismaClient,key:SheetKey,limit=100){
  assertLocal();
  if(!Object.values(key).every(v=>id.test(v))||!Number.isSafeInteger(limit)||limit<1||limit>100)fail('CESSAO_INVALID_BATCH');
  return db.$transaction(async tx=>{
    assertLocal();
    const locked=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenants WHERE id=${key.tenantId} FOR UPDATE`;
    if(locked.length!==1)fail('CESSAO_CONNECTION_UNAVAILABLE');
    const connection=await tx.universalConnection.findFirst({
      where:{id:key.connectionId,tenantId:key.tenantId,providerId:CESSAO_PROVIDER,authMethod:CESSAO_AUTH,
        enabled:false,revokedAt:null,tenant:{status:'active',slug:{startsWith:'cc03-qa-'}}},select:{id:true},
    });
    if(!connection)fail('CESSAO_CONNECTION_UNAVAILABLE');
    const draft=await tx.cessaoBindingDraft.findUnique({where:{tenantId:key.tenantId}});
    if(!draft||draft.connectionId!==key.connectionId)throw Error('CESSAO_BINDING_UNAVAILABLE');
    const binding=await tx.reservedOperation.findUnique({
      where:{tenantId_whatsappConnectionId:{tenantId:key.tenantId,whatsappConnectionId:draft.whatsappConnectionId}},
      include:{config:true,pipeline:{include:{stages:{orderBy:{orderIndex:'asc'}}}},whatsapp:true},
    });
    if(!binding||!binding.config.enabled||binding.pipeline.isDefault||binding.pipeline.isArchived||
      binding.pipeline.name!==CESSAO_PIPELINE_NAME||binding.whatsapp.status!=='connected'||binding.whatsapp.revokedAt!==null)
      throw Error('CESSAO_BINDING_UNAVAILABLE');
    const stages=binding.pipeline.stages;
    if(stages.length!==CESSAO_STAGES.length||stages.some((s,i)=>s.name!==CESSAO_STAGES[i]?.name||s.orderIndex!==i||s.isArchived))
      fail('CESSAO_STAGE_CONFLICT');
    const grant=await tx.operationMemberGrant.findUnique({
      where:{tenantId_membershipId_pipelineId:{tenantId:key.tenantId,membershipId:draft.membershipId,pipelineId:binding.pipelineId}},
      include:{restriction:{include:{membership:true}}},
    });
    if(!grant||grant.revokedAt!==null||grant.restriction.membership.status!=='active'||grant.restriction.membership.role!=='agent')
      throw Error('CESSAO_AGENT_UNAVAILABLE');
    const userId=grant.restriction.membership.userId;
    const activeGrants=await tx.operationMemberGrant.count({where:{tenantId:key.tenantId,membershipId:draft.membershipId,revokedAt:null}});
    if(activeGrants!==1)fail('CESSAO_AGENT_UNAVAILABLE');
    const legacy=await tx.tenantWhatsAppConnection.findFirst({
      where:{tenantId:key.tenantId,status:'connected',revokedAt:null},orderBy:[{connectedAt:'asc'},{id:'asc'}],select:{id:true},
    });
    if(!legacy||legacy.id===binding.whatsappConnectionId)fail('CESSAO_BINDING_UNAVAILABLE');
    const sheet=await tx.cessaoSheetSync.findUnique({where:{tenantId_connectionId_externalSheetId:key},select:{generation:true}});
    if(!sheet||sheet.generation<1)fail('CESSAO_SHEET_UNAVAILABLE');
    // Review cases stay pending; read at most 1000 unlinked rows and do not pretend to finish a large list.
    const rows=await tx.cessaoCaseSnapshot.findMany({
      where:{...key,leadLink:null},orderBy:{externalCaseId:'asc'},take:1001,
    });
    if(rows.length>1000)fail('CESSAO_REVIEW_BATCH_LIMIT');
    const eligible=rows.filter(r=>classifySyntheticCase(r.snapshot)==='new');
    let created=0;
    for(const row of eligible.slice(0,limit)){
      const lead=await tx.lead.create({data:{tenantId:key.tenantId,pipelineId:binding.pipelineId,
        stageId:stages[0]!.id,assignedTo:userId,name:'Caso sintético de cessão',source:'cessao_credit_qa',status:'open'}});
      await tx.cessaoCaseLead.create({data:{...key,externalCaseId:row.externalCaseId,leadId:lead.id}});
      created++;
    }
    return {created,review:rows.length-eligible.length,remainingEligible:eligible.length-created};
  },{maxWait:5000,timeout:30000});
}
