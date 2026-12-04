import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { isDisposableOperationDb } from '../lib/operation-access/qa-read-policy';
import { CESSAO_PROVIDER, CESSAO_AUTH } from '../lib/cessao-credit/config-policy';
import { createPartnerReadClient } from '../lib/cessao-credit/partner-read-client';
import { syncSyntheticSheet } from '../lib/cessao-credit/synthetic-sheet-sync';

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
