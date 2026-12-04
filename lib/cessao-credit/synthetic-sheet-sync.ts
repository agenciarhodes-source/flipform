import type { Prisma, PrismaClient } from '@prisma/client';
import { isDisposableOperationDb } from '../operation-access/qa-read-policy';
import { CESSAO_PROVIDER, CESSAO_AUTH } from './config-policy';
import { overlapCursor } from './partner-read-contract';
import { previewCaseBatch, type PartnerReadClient } from './partner-read-client';

type SheetKey={tenantId:string;connectionId:string;externalSheetId:string};
type Item=Awaited<ReturnType<typeof previewCaseBatch>>['cases'][number];
const syntheticId=/^[a-zA-Z0-9_-]{1,128}$/;
const fail=(code:string):never=>{throw Error(code);};
function ensureLocal(){
  if(process.env.CI!=='true'||process.env.VERCEL==='1'||process.env.VERCEL_ENV||
     !isDisposableOperationDb(process.env.DATABASE_URL)||!isDisposableOperationDb(process.env.DIRECT_URL))fail('CESSAO_LOCAL_ONLY');
}
async function checkConnection(tx:Prisma.TransactionClient,key:SheetKey){
  const row=await tx.universalConnection.findFirst({
    where:{id:key.connectionId,tenantId:key.tenantId,providerId:CESSAO_PROVIDER,authMethod:CESSAO_AUTH,
      enabled:false,revokedAt:null,tenant:{status:'active',slug:{startsWith:'cc03-qa-'}}},
    select:{id:true},
  });
  if(!row)fail('CESSAO_CONNECTION_UNAVAILABLE');
}
function projection(item:Item){
  // Fixed allowlist: no name, phone, CPF, PIX, raw response, or local lead fields.
  return {baseCents:item.baseCents,offersCents:item.offersCents,selectedOffer:item.selectedOffer,
    accepted:item.accepted,payoutCompleted:item.payoutCompleted,payoutBeforeAssignment:item.payoutBeforeAssignment};
}
function canonical(v:unknown):string{
  if(v===null||typeof v!=='object')return JSON.stringify(v)??'undefined';
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  const obj=v as Record<string,unknown>;
  return '{'+Object.keys(obj).sort().map(k=>JSON.stringify(k)+':'+canonical(obj[k])).join(',')+'}';
}
/**
 * Synthetic-only persisted synchronization. No HTTP route, job, or real transport calls this.
 * Sheet-local identity is conservative pending supplier confirmation of case ID stability.
 */
export async function syncSyntheticSheet(db:PrismaClient,key:SheetKey,client:PartnerReadClient,maxPages=10){
  ensureLocal();
  if(!Object.values(key).every(v=>syntheticId.test(v)))fail('CESSAO_INVALID_SHEET_KEY');
  const before=await db.$transaction(async tx=>{
    await checkConnection(tx,key);
    return tx.cessaoSheetSync.findUnique({where:{tenantId_connectionId_externalSheetId:key},select:{generation:true,checkpoint:true}});
  });
  const batch=await previewCaseBatch(client,{sheetId:key.externalSheetId,maxPages,
    ...(before?.checkpoint?{changedSince:overlapCursor(before.checkpoint)}:{})});
  return db.$transaction(async tx=>{
    ensureLocal();
    // Serialize all sheet writes for this tenant. Revalidate after reading remote fixture.
    const locked=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenants WHERE id=${key.tenantId} FOR UPDATE`;
    if(locked.length!==1)fail('CESSAO_CONNECTION_UNAVAILABLE');
    await checkConnection(tx,key);
    const where={tenantId_connectionId_externalSheetId:key};
    const current=await tx.cessaoSheetSync.findUnique({where,select:{generation:true,checkpoint:true}});
    if((current?.generation??-1)!==(before?.generation??-1)||current?.checkpoint!==before?.checkpoint)fail('CESSAO_CONCURRENT_SYNC');
    if((current?.generation??0)>=2147483647)fail('CESSAO_GENERATION_LIMIT');
    if(!current)await tx.cessaoSheetSync.create({data:key});
    let created=0,updated=0,unchanged=0,stale=0;
    let checkpoint=current?.checkpoint??null;
    for(const item of batch.cases){
      if(item.externalSheetId!==key.externalSheetId)fail('CESSAO_WRONG_SHEET');
      const caseKey={...key,externalCaseId:item.externalCaseId};
      const caseWhere={tenantId_connectionId_externalSheetId_externalCaseId:caseKey};
      const existing=await tx.cessaoCaseSnapshot.findUnique({where:caseWhere});
      const revision=BigInt(item.revision),snapshot=projection(item);
      if(existing&&revision<existing.revision){stale++;continue;}
      if(existing&&revision===existing.revision){
        if(existing.sourceUpdatedAt!==item.updatedAt||canonical(existing.snapshot)!==canonical(snapshot))fail('CESSAO_REVISION_CONFLICT');
        unchanged++;
      }else{
        if(existing&&Date.parse(item.updatedAt)<Date.parse(existing.sourceUpdatedAt))fail('CESSAO_TIMESTAMP_REGRESSION');
        const data={revision,sourceUpdatedAt:item.updatedAt,snapshot};
        if(existing){await tx.cessaoCaseSnapshot.update({where:caseWhere,data});updated++;}
        else{await tx.cessaoCaseSnapshot.create({data:{...caseKey,...data}});created++;}
      }
      if(!checkpoint||Date.parse(item.updatedAt)>Date.parse(checkpoint))checkpoint=item.updatedAt;
    }
    // A stale response may be an unstable supplier snapshot; do not advance the cursor.
    if(stale)checkpoint=current?.checkpoint??null;
    await tx.cessaoSheetSync.update({where,data:{checkpoint,generation:{increment:1}}});
    return {created,updated,unchanged,stale,total:batch.total,checkpoint};
  },{maxWait:5000,timeout:30000});
}
