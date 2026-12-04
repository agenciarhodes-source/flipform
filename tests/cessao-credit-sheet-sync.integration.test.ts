import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { HTTP_QA, httpQa } from './cessao-http-qa-helper';
import { PrismaClient } from '@prisma/client';
import { isDisposableOperationDb } from '../lib/operation-access/qa-read-policy';
import { CESSAO_PROVIDER, CESSAO_AUTH } from '../lib/cessao-credit/config-policy';
import { createPartnerReadClient } from '../lib/cessao-credit/partner-read-client';
import { syncSyntheticSheet } from '../lib/cessao-credit/synthetic-sheet-sync';
import { readNegotiationSheet } from '../lib/cessao-credit/negotiation-read';
import { provisionSyntheticOperation } from '../lib/cessao-credit/synthetic-operation-provision';
import { negotiationSnapshot, parseNegotiationLeadId } from '../lib/cessao-credit/negotiation-projection';
import { operationQaApiPermitted, operationQaRequestPermitted } from '../lib/operation-access/qa-read-policy';
import { classifySyntheticCase, materializeSyntheticCases } from '../lib/cessao-credit/synthetic-case-materialization';
import { CESSAO_STAGES, CESSAO_PIPELINE_NAME } from '../lib/cessao-credit/binding-policy';

const syntheticKey='fjc_'+'a'.repeat(12)+'_'+'b'.repeat(64);
const time1='2026-12-01T12:00:00Z',time2='2026-12-02T12:00:00Z';
function item(id:string,revision:number,updated_at:string,sheet='sheet-a',amount=345000){
  return {id,revision,updated_at,import_sheet_id:sheet,source_data:{base_cents:amount,offers:[{cents:241500}],cpf:'fixture-do-not-store'},selected_offer:1,offer_accepted:null,payout_completed:false,payout_before_assignment:null};
}
function client(items:unknown[], expectedCursor?:string,total=items.length){
  return createPartnerReadClient({key:syntheticKey,budget:5,transport:async req=>{
    const url=new URL(req.url);
    assert.equal(url.searchParams.get('alterado_desde'),expectedCursor??null);
    return {status:200,body:{dados:{pagina:1,limite:100,total,itens:items}}};
  }});
}

test('synthetic sync: idempotence, revisions, rollback, sheet and tenant isolation',{skip:process.env.CI!=='true'},async()=>{
  if(!isDisposableOperationDb(process.env.DATABASE_URL)||!isDisposableOperationDb(process.env.DIRECT_URL))throw Error('Local DB required');
  const db=new PrismaClient();
  const tenants:string[]=[];
  try{
    const a=await db.tenant.create({data:{name:'Synthetic import A',slug:'cc03-qa-a-'+randomUUID()}});
    tenants.push(a.id);
    const b=await db.tenant.create({data:{name:'Synthetic import B',slug:'cc03-qa-b-'+randomUUID()}});
    tenants.push(b.id);
    const ca=await db.universalConnection.create({data:{tenantId:a.id,providerId:CESSAO_PROVIDER,authMethod:CESSAO_AUTH,enabled:false}});
    const cb=await db.universalConnection.create({data:{tenantId:b.id,providerId:CESSAO_PROVIDER,authMethod:CESSAO_AUTH,enabled:false}});
    const key={tenantId:a.id,connectionId:ca.id,externalSheetId:'sheet-a'};
    const first=item('case-1',1,time1);
    const cursor1='2026-12-01T11:59:00.000Z',cursor2='2026-12-02T11:59:00.000Z';
    assert.deepEqual(await syncSyntheticSheet(db,key,client([first])),{created:1,updated:0,unchanged:0,stale:0,total:1,checkpoint:time1});
    assert.equal((await syncSyntheticSheet(db,key,client([first],cursor1))).unchanged,1);
    const newer=item('case-1',2,time2,'sheet-a',350000);
    assert.equal((await syncSyntheticSheet(db,key,client([newer],cursor1))).updated,1);
    assert.equal((await syncSyntheticSheet(db,key,client([first],cursor2))).stale,1);
    const prior=await db.cessaoSheetSync.findUniqueOrThrow({where:{tenantId_connectionId_externalSheetId:key}});
    await assert.rejects(syncSyntheticSheet(db,key,client([item('case-2',1,time2),item('case-1',2,time2,'sheet-a',999999)],cursor2)),/CESSAO_REVISION_CONFLICT/);
    assert.equal(await db.cessaoCaseSnapshot.count({where:key}),1);
    const after=await db.cessaoSheetSync.findUniqueOrThrow({where:{tenantId_connectionId_externalSheetId:key}});
    assert.equal(after.generation,prior.generation);
    assert.equal(after.checkpoint,time2);
    await assert.rejects(syncSyntheticSheet(db,key,client([],cursor2,1)));
    assert.equal((await db.cessaoSheetSync.findUniqueOrThrow({where:{tenantId_connectionId_externalSheetId:key}})).generation,prior.generation);
    assert.equal((await syncSyntheticSheet(db,key,client([],cursor2))).checkpoint,time2);
    const secondSheet={...key,externalSheetId:'sheet-b'};
    await syncSyntheticSheet(db,secondSheet,client([item('case-1',1,time1,'sheet-b')]));
    assert.equal(await db.cessaoCaseSnapshot.count({where:{tenantId:a.id}}),2);
    await assert.rejects(syncSyntheticSheet(db,{...key,tenantId:b.id},client([first])),/CESSAO_CONNECTION_UNAVAILABLE/);
    await syncSyntheticSheet(db,{...key,tenantId:b.id,connectionId:cb.id},client([first]));
    const rows=await db.cessaoCaseSnapshot.findMany({where:{tenantId:a.id}});
    assert.equal(rows.length,2);
    assert.ok(rows.every(r=>!JSON.stringify(r.snapshot).includes('fixture-do-not-store')));
    assert.equal(rows.find(r=>r.externalSheetId==='sheet-a')?.revision,2n);
    assert.equal(await db.lead.count({where:{tenantId:{in:tenants}}}),0);
    assert.equal(await db.conversation.count({where:{tenantId:{in:tenants}}}),0);
    assert.equal(await db.universalConnection.count({where:{tenantId:{in:tenants},enabled:true}}),0);
  }finally{
    await db.cessaoCaseSnapshot.deleteMany({where:{tenantId:{in:tenants}}});
    await db.cessaoSheetSync.deleteMany({where:{tenantId:{in:tenants}}});
    await db.universalConnection.deleteMany({where:{tenantId:{in:tenants}}});
    await db.tenant.deleteMany({where:{id:{in:tenants}}});
    await db.$disconnect();
  }
});


test('initial synthetic classification never infers signature, rejection or payment',()=>{
  const base={accepted:null,payoutCompleted:false,payoutBeforeAssignment:null,selectedOffer:null};
  assert.equal(classifySyntheticCase(base),'new');
  for(const row of [{...base,accepted:true},{...base,accepted:false},{...base,payoutCompleted:true},{...base,payoutBeforeAssignment:true},{...base,selectedOffer:1},null,{}])
    assert.equal(classifySyntheticCase(row),'review');
});

test('case materialization creates one independent lead and preserves local work',{skip:process.env.CI!=='true'},async()=>{
  if(!isDisposableOperationDb(process.env.DATABASE_URL)||!isDisposableOperationDb(process.env.DIRECT_URL))throw Error('Local DB required');
  const db=new PrismaClient();
  let tenantId:string|undefined,userId:string|undefined;
  const extraUsers:string[]=[];
  const suffix=randomUUID();
  try{
    const t=await db.tenant.create({data:{name:'Synthetic materialization',slug:'cc03-qa-materialize-'+suffix}});
    tenantId=t.id;
    const u=await db.user.create({data:{name:'Synthetic agent',email:'materialize-'+suffix+'@example.invalid',passwordHash:'synthetic-unusable'}});
    userId=u.id;
    const member=await db.tenantUser.create({data:{tenantId:t.id,userId:u.id,role:'agent'}});
    const owner=await db.user.create({data:{name:'Synthetic owner',email:'owner-'+suffix+'@example.invalid',passwordHash:'synthetic-unusable'}});
    extraUsers.push(owner.id);
    const other=await db.user.create({data:{name:'Synthetic sales agent',email:'sales-'+suffix+'@example.invalid',passwordHash:'synthetic-unusable'}});
    extraUsers.push(other.id);
    await db.tenantUser.create({data:{tenantId:t.id,userId:owner.id,role:'owner'}});
    await db.tenantUser.create({data:{tenantId:t.id,userId:other.id,role:'agent'}});

    const connection=await db.universalConnection.create({data:{tenantId:t.id,providerId:CESSAO_PROVIDER,authMethod:CESSAO_AUTH,enabled:false}});
    const sales=await db.pipeline.create({data:{tenantId:t.id,name:'Sales',isDefault:true,stages:{create:{name:'New',orderIndex:0}}},include:{stages:true}});
    const commercial=await db.lead.create({data:{tenantId:t.id,pipelineId:sales.id,stageId:sales.stages[0]!.id,name:'Existing sales lead',phone:'000000000'}});

    await db.tenantWhatsAppConnection.create({data:{tenantId:t.id,wabaId:'qa-'+suffix,phoneNumberId:'legacy-'+suffix,connectedAt:new Date('2026-01-01')}});
    const wa=await db.tenantWhatsAppConnection.create({data:{tenantId:t.id,wabaId:'qa-'+suffix,phoneNumberId:'credit-'+suffix,connectedAt:new Date('2026-02-01')}});
    await db.cessaoBindingDraft.create({data:{tenantId:t.id,connectionId:connection.id,membershipId:member.id,whatsappConnectionId:wa.id,updatedBy:u.id}});
    const ownerActor={tenantId:t.id,userId:owner.id,role:'owner'};
    await assert.rejects(provisionSyntheticOperation(db,{...ownerActor,userId:u.id},1),/CESSAO_PROVISION_CONFLICT/);
    await assert.rejects(provisionSyntheticOperation(db,ownerActor,2),/CESSAO_DRAFT_REVISION/);
    await db.lead.update({where:{id:commercial.id},data:{assignedTo:u.id}});
    await assert.rejects(provisionSyntheticOperation(db,ownerActor,1),/CESSAO_BINDING_OCCUPIED/);
    assert.equal(await db.pipeline.count({where:{tenantId:t.id}}),1);
    assert.equal(await db.operationAccessConfig.count({where:{tenantId:t.id}}),0);
    await db.lead.update({where:{id:commercial.id},data:{assignedTo:null}});
    const provisioned=await provisionSyntheticOperation(db,ownerActor,1);
    const pipeline=await db.pipeline.findUniqueOrThrow({where:{id:provisioned.pipelineId},include:{stages:{orderBy:{orderIndex:'asc'}}}});
    assert.equal(pipeline.name,CESSAO_PIPELINE_NAME);
    assert.deepEqual(pipeline.stages.map(s=>s.name),CESSAO_STAGES.map(s=>s.name));
    assert.equal(pipeline.isDefault,false);
    assert.equal(provisioned.qaOnly,true);
    assert.equal((await db.pipeline.findUniqueOrThrow({where:{id:sales.id}})).isDefault,true);
    assert.equal(await db.whatsAppNumberAccess.count({where:{tenantId:t.id,userId:u.id,connectionId:wa.id}}),1);
    assert.equal((await db.universalConnection.findUniqueOrThrow({where:{id:connection.id}})).enabled,false);
    assert.equal(await db.universalConnectionAudit.count({where:{tenantId:t.id,connectionId:connection.id,action:'cessao.operation.provisioned.synthetic'}}),1);
    await assert.rejects(provisionSyntheticOperation(db,ownerActor,1),/CESSAO_PROVISION_CONFLICT/);
    assert.equal(await db.pipeline.count({where:{tenantId:t.id}}),2);
    const key={tenantId:t.id,connectionId:connection.id,externalSheetId:'sheet-a'};
    const fresh={...item('new',1,time1),selected_offer:null};
    const accepted={...item('accepted',1,time1),offer_accepted:true};
    await syncSyntheticSheet(db,key,client([fresh,accepted]));
    assert.deepEqual(await materializeSyntheticCases(db,key),{created:1,review:1,remainingEligible:0});
    assert.deepEqual(await materializeSyntheticCases(db,key),{created:0,review:1,remainingEligible:0});
    const link=await db.cessaoCaseLead.findFirstOrThrow({where:key,include:{lead:true}});
    assert.equal(link.externalCaseId,'new');
    assert.equal(link.lead.assignedTo,u.id);
    assert.equal(link.lead.pipelineId,pipeline.id);
    assert.equal(link.lead.status,'open');
    assert.equal(link.lead.saleValueCents,null);
    assert.equal(link.lead.phone,null);
    const identity={tenantId:t.id,userId:u.id,role:'agent'};
    const sessionFor=(user:{id:string;email:string;name:string;sessionVersion:number},role:string)=>({
      tenantId:t.id,tenantSlug:t.slug,userId:user.id,email:user.email,name:user.name,role,sv:user.sessionVersion,
    });
    const creditSession=sessionFor(u,'agent'), ownerSession=sessionFor(owner,'owner'), salesSession=sessionFor(other,'agent');
    const qa='/api/operation-access/qa';
    const negotiationPath=qa+'/negotiation?leadId='+encodeURIComponent(link.leadId);
    if(HTTP_QA){
      const plan=await db.plan.upsert({where:{slug:'pro'},update:{},create:{slug:'pro',name:'Synthetic Pro',price:0}});
      await db.tenant.update({where:{id:t.id},data:{planId:plan.id}});
      const contact=await db.externalContactIdentity.create({data:{tenantId:t.id,channel:'whatsapp',externalUserId:'qa-'+suffix}});
      const chat=await db.conversation.create({data:{tenantId:t.id,channel:'whatsapp',externalContactIdentityId:contact.id,whatsappConnectionId:wa.id,leadId:link.leadId,assignedTo:u.id}});
      await httpQa(null,negotiationPath,401);
      const ownerPipelines=await httpQa(ownerSession,qa+'/read?resource=pipelines',200);
      assert.deepEqual(ownerPipelines.items.map((p:{id:string})=>p.id).sort(),[sales.id,pipeline.id].sort());
      const agentPipelines=await httpQa(creditSession,qa+'/read?resource=pipelines',200);
      assert.deepEqual(agentPipelines.items.map((p:{id:string})=>p.id),[pipeline.id]);
      const salesPipelines=await httpQa(salesSession,qa+'/read?resource=pipelines',200);
      assert.deepEqual(salesPipelines.items.map((p:{id:string})=>p.id),[sales.id]);
      await httpQa(creditSession,qa+'/read?resource=leads&id='+commercial.id,404);
      await httpQa(salesSession,qa+'/read?resource=leads&id='+link.leadId,404);
      await httpQa(creditSession,qa+'/read?resource=conversations&id='+chat.id,200);
      await httpQa(salesSession,qa+'/read?resource=conversations&id='+chat.id,404);
      const metrics=await httpQa(creditSession,qa+'/metrics',200);
      assert.equal(metrics.totalLeads,1);
      assert.deepEqual(metrics.pipelines.map((p:{pipelineId:string})=>p.pipelineId),[pipeline.id]);
      const ownerMetrics=await httpQa(ownerSession,qa+'/metrics',200);
      assert.equal(ownerMetrics.totalLeads,2);
      const financial=await httpQa(creditSession,negotiationPath,200);
      assert.equal(financial.financial.baseCents,345000);
      assert.deepEqual(await httpQa(ownerSession,negotiationPath,200),financial);
      await httpQa(salesSession,negotiationPath,404);
      await httpQa({...creditSession,role:'owner'},qa+'/read?resource=leads&id='+commercial.id,404);
      await httpQa(creditSession,negotiationPath+'&tenantId=other',400);
      for(const path of ['/dashboard','/api/leads','/api/inbox/conversations','/api/webhooks/whatsapp','/api/integrations/cessao-credit/config']){
        await httpQa(creditSession,path,403);
      }
      await httpQa(creditSession,negotiationPath,403,'POST');
      await db.conversation.delete({where:{id:chat.id}});
      await db.externalContactIdentity.delete({where:{id:contact.id}});
      console.log('CESSAO_AUTHENTICATED_HTTP_OK');
    }

    const read=(actor:typeof identity,id:string)=>db.$transaction(tx=>readNegotiationSheet(tx,actor,id));
    const sheet=await read(identity,link.leadId);
    assert.equal(sheet?.financial.baseCents,345000);
    assert.deepEqual(sheet?.financial.offersCents,[241500]);
    assert.equal(sheet?.financial.selectedOffer,null);
    assert.equal(sheet?.contractSignature,'unverified');
    assert.equal(sheet?.recognizedRevenueCents,null);
    assert.equal(sheet?.selectedAmountCents,null);
    assert.equal(sheet?.sourceRevision,'1');
    assert.equal(sheet?.stageName,'Novo lead');
    assert.deepEqual(await read({...identity,userId:owner.id,role:'owner'},link.leadId),sheet);
    assert.equal(await read({...identity,userId:other.id},link.leadId),null);
    assert.equal(await read({...identity,role:'owner'},link.leadId),null);
    assert.equal(await read({...identity,tenantId:'other-tenant'},link.leadId),null);
    assert.equal(await read(identity,commercial.id),null);
    assert.equal(await read({...identity,userId:owner.id,role:'owner'},commercial.id),null);
    assert.equal(await read(identity,'not-found'),null);

    const next=pipeline.stages.find(s=>s.orderIndex===1)!;
    await db.lead.update({where:{id:link.leadId},data:{stageId:next.id,name:'Local work preserved'}});
    await syncSyntheticSheet(db,key,client([{...fresh,revision:2,updated_at:time2,offer_accepted:true}],'2026-12-01T11:59:00.000Z'));
    assert.equal((await materializeSyntheticCases(db,key)).created,0);
    const preserved=await db.lead.findUniqueOrThrow({where:{id:link.leadId}});
    assert.equal(preserved.stageId,next.id);
    assert.equal(preserved.name,'Local work preserved');
    const refreshed=await read(identity,link.leadId);
    assert.equal(refreshed?.sourceRevision,'2');
    assert.equal(refreshed?.financial.accepted,true);
    assert.equal(refreshed?.stageName,'Em atendimento');
    assert.equal(refreshed?.contractSignature,'unverified');
    assert.equal((await db.lead.findUniqueOrThrow({where:{id:commercial.id}})).name,'Existing sales lead');
    assert.equal(await db.conversation.count({where:{tenantId:t.id}}),0);
    await db.operationMemberGrant.update({where:{tenantId_membershipId_pipelineId:{tenantId:t.id,membershipId:member.id,pipelineId:pipeline.id}},data:{revokedAt:new Date()}});
    await assert.rejects(materializeSyntheticCases(db,key),/CESSAO_AGENT_UNAVAILABLE/);
    assert.equal(await read(identity,link.leadId),null);
    if(HTTP_QA){
      await httpQa(creditSession,negotiationPath,404);
      await httpQa(creditSession,qa+'/metrics',404);
      await httpQa(creditSession,qa+'/read?resource=pipelines',404);
      console.log('CESSAO_HTTP_REVOCATION_OK');
    }
  }finally{
    if(tenantId){
      const where={tenantId};
      await db.conversation.deleteMany({where});
      await db.externalContactIdentity.deleteMany({where});
      await db.cessaoCaseLead.deleteMany({where});
      await db.cessaoCaseSnapshot.deleteMany({where});
      await db.cessaoSheetSync.deleteMany({where});
      await db.cessaoBindingDraft.deleteMany({where});
      await db.whatsAppNumberAccess.deleteMany({where});
      await db.universalConnectionAudit.deleteMany({where});
      await db.operationMemberGrant.deleteMany({where});
      await db.operationMemberRestriction.deleteMany({where});
      await db.reservedOperation.deleteMany({where});
      await db.operationAccessConfig.deleteMany({where});
      await db.lead.deleteMany({where});
      await db.universalConnection.deleteMany({where});
      await db.tenantWhatsAppConnection.deleteMany({where});
      await db.tenant.delete({where:{id:tenantId}});
    }
    if(userId)await db.user.delete({where:{id:userId}});
    if(extraUsers.length)await db.user.deleteMany({where:{id:{in:extraUsers}}});
    await db.$disconnect();
  }
});

test('negotiation projection is minimal, typed and does not infer selected amount',()=>{
  const valid={baseCents:345000,offersCents:[241500,276000],selectedOffer:3,accepted:null,payoutCompleted:false,payoutBeforeAssignment:null};
  assert.deepEqual(negotiationSnapshot({...valid,cpf:'not-returned',pixKey:'not-returned'}),valid);
  for(const invalid of [{...valid,baseCents:-1},{...valid,offersCents:[1.5]},{...valid,offersCents:[1,2,3,4]},{...valid,selectedOffer:4},{...valid,accepted:'yes'},null,{}])assert.equal(negotiationSnapshot(invalid),null);
  assert.equal(parseNegotiationLeadId(new URLSearchParams('leadId=lead-a')),'lead-a');
  for(const q of ['','leadId=a&leadId=b','leadId=a&tenantId=b','leadId=','leadId=a%2Fb'])assert.equal(parseNegotiationLeadId(new URLSearchParams(q)),null);
});
test('negotiation endpoint is exact and GET-only under isolated QA',()=>{
  const url='postgresql://postgres:postgres@127.0.0.1:5432/flipform_ci?schema=public';
  const env={CI:'true',CC02_OPERATION_QA_ENABLED:'1',DATABASE_URL:url,DIRECT_URL:url};
  const path='/api/operation-access/qa/negotiation';
  assert.equal(operationQaRequestPermitted(env,'localhost','GET',path),true);
  assert.equal(operationQaApiPermitted(env,'localhost','GET',path),true);
  assert.equal(operationQaRequestPermitted(env,'localhost','POST',path),false);
  assert.equal(operationQaRequestPermitted(env,'localhost','GET',path+'/'),false);
});
