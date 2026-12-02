import 'server-only';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {prisma} from '@/lib/prisma';
import {tenantHasFeature} from '@/lib/billing/tenant-features';
import {revealLeadCpf} from '@/lib/leads/cpf';
import {zapSignApiToken,zapSignSettings} from '@/lib/contracts/zapsign';
import {ZAPSIGN_API_BASE} from '@/lib/contracts/zapsign-rules';
import {enqueueAndDispatchWhatsAppTextMessage} from '@/lib/meta/whatsapp-outbound';
import {readClosingTemplate} from '@/lib/closing-documents/store';
import {readAttachmentObject,resolveAttachmentStorage,createAttachmentUploadUrl,attachmentObjectExists} from '@/lib/storage/attachment-storage';
import {artifactSchema,caseInfo,contractDocumentManifest,draftEnabled,draftObjectKey,DraftError,signerBinding,type Scope} from './contract-draft-service';
import {contractDraftPlan} from './contract-draft-rules';
import {manualSigningTenantEnabled,MANUAL_PROVIDER,MAX_SIGNING_PDF_BYTES,safeSignerUrl,selectSigningBatch,signingDocState,uploadBody,releaseReady,signingBatchUsable} from './manual-signing-rules';

const uuid=z.string().guid();
const hex=z.string().regex(/^[a-f0-9]{64}$/);
export const signingRequest=z.discriminatedUnion('action',[
  z.object({action:z.literal('prepare'),batchId:uuid,draftId:uuid,confirmed:z.literal(true)}).strict(),
  z.object({action:z.literal('refresh'),draftId:uuid}).strict(),
  z.object({action:z.literal('send'),draftId:uuid,confirmed:z.literal(true)}).strict(),
  z.object({action:z.literal('release'),batchId:uuid,approvals:z.array(z.object({draftId:uuid,hash:hex}).strict()).min(1).max(6),confirmed:z.literal(true)}).strict()
]);
const sha=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const RETENTION=365*5*86400_000; // Existing signed-contract retention; separately approved before activation.
function storage(){
  const s=resolveAttachmentStorage();if(!s.ready)throw new DraftError('not_ready');return s.config;
}
export async function signingEnabled(scope:Scope){
  if(!draftEnabled()||!manualSigningTenantEnabled(scope.tenantId)||process.env.GOJUS_SIGNING_RETENTION_VERIFIED!=='1'||!await tenantHasFeature(scope.tenantId,'gojus_sheet')||!await tenantHasFeature(scope.tenantId,'closing_signed_check')||!await tenantHasFeature(scope.tenantId,'lead_cpf'))return false;
  const s=await zapSignSettings(scope.tenantId);return s.ready&&s.allowed&&s.enabled&&s.hasToken;
}
// Batch metadata persists in the audit ledger independently of the temporary DOCX.
async function signingBatchMetadata(scope:Scope,batchId:string){
  const rows=await prisma.auditLog.findMany({where:{tenantId:scope.tenantId,entityType:'lead',entityId:scope.leadId,action:'gojus.contract_draft_generated',metadata:{path:['batchId'],equals:batchId}},orderBy:[{createdAt:'desc'},{id:'desc'}],take:7,select:{id:true,metadata:true,createdAt:true}});
  const drafts=rows.flatMap(row=>{const item=artifactSchema.safeParse(row.metadata);return item.success&&item.data.batchId===batchId?[{id:row.id,...item.data,createdAt:row.createdAt.toISOString()}]:[];});
  if(!drafts.length||drafts.length>6||drafts.length!==rows.length||drafts.some(d=>d.conversationId!==drafts[0]!.conversationId))throw new DraftError('invalid');
  return drafts;
}
async function batch(scope:Scope,batchId:string,phase:'prepare'|'existing'){
  const drafts=await signingBatchMetadata(scope,batchId);
  const first=drafts.find(d=>d.batchId===batchId);
  if(!first||!first.checklistId||first.situation!=='adult')throw new DraftError('invalid');
  const data=await caseInfo(scope),c=data.choices.find(x=>x.conversationId===first.conversationId);
  if(!c)throw new DraftError('changed');
  const plan=contractDraftPlan(data.templates,c.checklistId,'adult');
  if(!plan.ready||!data.lead.name?.trim())throw new DraftError('not_ready');
  const manifest=await contractDocumentManifest(scope,c.conversationId,c.checklistId);
  const selected=selectSigningBatch(drafts,{batchId,conversationId:c.conversationId,checklistId:c.checklistId,revision:c.revision,manifest:manifest.fingerprint,templateIds:plan.templates.map(t=>t.id)});
  if(!selected)throw new DraftError('changed');
  const binding=signerBinding(scope,data.lead.name,await revealLeadCpf(scope));
  if(!binding||selected.some(d=>d.signerBinding!==binding))throw new DraftError('changed');
  const providerRows=phase==='existing'?await prisma.leadContract.findMany({where:{tenantId:scope.tenantId,leadId:scope.leadId,conversationId:c.conversationId,checklistId:c.checklistId,provider:MANUAL_PROVIDER,id:{in:selected.map(d=>d.id)}},select:{id:true}}):[];
  if(!signingBatchUsable(selected,phase,providerRows.map(r=>r.id)))throw new DraftError('changed');
  // Keep the stale-revision guard even after the temporary drafts expire.
  const newer=await prisma.auditLog.findFirst({where:{tenantId:scope.tenantId,entityType:'lead',entityId:scope.leadId,action:'gojus.contract_draft_generated',metadata:{path:['conversationId'],equals:c.conversationId},createdAt:{gte:new Date(first.createdAt)},id:{notIn:selected.map(d=>d.id)}},select:{id:true}});
  if(newer)throw new DraftError('changed');
  return {selected,c,manifest,signer:data.lead.name.trim()};
}
async function artifact(scope:Scope,id:string){
  const row=await prisma.auditLog.findFirst({where:{id,tenantId:scope.tenantId,entityType:'lead',entityId:scope.leadId,action:'gojus.contract_draft_generated'},select:{metadata:true}});
  const a=artifactSchema.safeParse(row?.metadata);if(!a.success||!a.data.batchId||a.data.situation!=='adult')throw new DraftError('invalid');
  return a.data;
}
async function contract(scope:Scope,id:string){
  const row=await prisma.leadContract.findFirst({where:{id,tenantId:scope.tenantId,leadId:scope.leadId,provider:MANUAL_PROVIDER}});
  if(!row)throw new DraftError('invalid');return row;
}
function fileId(id:string,kind:'original'|'signed'){
  const h=createHash('sha256').update('gojus-signing:'+id+':'+kind).digest('hex');
  return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32);
}
async function readPdf(url:string){
  const r=await fetch(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
  if(!r.ok||!r.body)throw new DraftError('unavailable');
  const reader=r.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  try{while(true){const x=await reader.read();if(x.done)break;size+=x.value.byteLength;if(size>MAX_SIGNING_PDF_BYTES)throw new DraftError('invalid');chunks.push(x.value);}}
  finally{await reader.cancel().catch(()=>undefined);}
  const bytes=Buffer.concat(chunks,size);
  if(bytes.subarray(0,5).toString('ascii')!=='%PDF-')throw new DraftError('invalid');
  return bytes;
}
async function storedPdf(scope:Scope,id:string,kind:'original'|'signed'){
  const attachmentId=fileId(id,kind);
  const row=await prisma.chatAttachment.findFirst({where:{id:attachmentId,tenantId:scope.tenantId,status:'ready',expiresAt:{gt:new Date()}},select:{id:true,objectKey:true,sizeBytes:true,conversationId:true,clientMessageId:true}});
  if(!row||row.objectKey!==`tenants/${scope.tenantId}/contracts/${attachmentId}`||row.clientMessageId!==`gojus-signing:${id}:${kind}`)return null;
  const audit=await prisma.auditLog.findFirst({where:{tenantId:scope.tenantId,entityType:'lead',entityId:scope.leadId,action:'gojus.signing_pdf_stored',metadata:{path:['attachmentId'],equals:attachmentId}},select:{metadata:true}});
  const parsed=z.object({hash:hex,attachmentId:uuid,draftId:uuid,kind:z.enum(['original','signed'])}).safeParse(audit?.metadata);
  if(!parsed.success||parsed.data.draftId!==id||parsed.data.kind!==kind)return null;
  return {id:row.id,hash:parsed.data.hash,objectKey:row.objectKey,sizeBytes:row.sizeBytes,conversationId:row.conversationId};
}
async function keepPdf(scope:Scope,row:Awaited<ReturnType<typeof contract>>,kind:'original'|'signed',bytes:Buffer){
  const id=fileId(row.id,kind),hash=sha(bytes),cfg=storage(),key=`tenants/${scope.tenantId}/contracts/${id}`;
  const prior=await storedPdf(scope,row.id,kind);
  if(prior){if(prior.hash!==hash||!await attachmentObjectExists(cfg,{key,sizeBytes:bytes.length}))throw new DraftError('changed');return prior;}
  // Never overwrite an existing ready object, even if its audit record is missing.
  const existing=await prisma.chatAttachment.findUnique({where:{id}});
  // An interrupted upload stays pending for manual reconciliation. No writer may
  // overwrite a previous attempt, including one that has not yet committed.
  if(existing)throw new DraftError('changed');
  await prisma.chatAttachment.create({data:{id,tenantId:scope.tenantId,conversationId:row.conversationId,sessionRef:'contract:'+row.id,clientMessageId:`gojus-signing:${row.id}:${kind}`,objectKey:key,name:(kind==='signed'?'Assinado':'Para conferência')+' - '+row.id.slice(0,8)+'.pdf',mimeType:'application/pdf',sizeBytes:bytes.length,status:'pending',expiresAt:new Date(Date.now()+RETENTION)}});
  const uploaded=await fetch(createAttachmentUploadUrl(cfg,{key,contentType:'application/pdf',contentLength:bytes.length}),{method:'PUT',headers:{'Content-Type':'application/pdf','Content-Length':String(bytes.length)},body:Buffer.from(bytes),redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!uploaded.ok)throw new DraftError('unavailable');
  const saved=await readAttachmentObject(cfg,{key,maxBytes:MAX_SIGNING_PDF_BYTES});
  if(!saved||sha(saved)!==hash)throw new DraftError('unavailable');
  await prisma.$transaction(async tx=>{
    const changed=await tx.chatAttachment.updateMany({where:{id,tenantId:scope.tenantId,status:'pending'},data:{status:'ready'}});
    if(changed.count!==1)throw new DraftError('changed');
    await tx.auditLog.create({data:{tenantId:scope.tenantId,userId:scope.userId,entityType:'lead',entityId:scope.leadId,action:'gojus.signing_pdf_stored',metadata:{attachmentId:id,draftId:row.id,kind,hash}}});
  });
  return {id,hash,objectKey:key,sizeBytes:bytes.length,conversationId:row.conversationId};
}
async function stateOf(scope:Scope,row:Awaited<ReturnType<typeof contract>>){
  const token=await zapSignApiToken(scope.tenantId);
  if(!token||!row.providerDocToken)throw new DraftError('not_ready');
  const response=await fetch(ZAPSIGN_API_BASE+'/docs/'+encodeURIComponent(row.providerDocToken)+'/',{headers:{Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
  const state=response.ok?signingDocState(await response.json().catch(()=>null),row.id,row.providerDocToken):null;
  if(!state)throw new DraftError('unavailable');
  const a=await artifact(scope,row.id);
  const binding=signerBinding(scope,state.signerName,await revealLeadCpf(scope));
  if(!binding||a.signerBinding!==binding)throw new DraftError('changed');
  return state;
}
export async function signingView(scope:Scope){
  const enabled=await signingEnabled(scope);
  if(!enabled)return {enabled:false,items:[]};
  const rows=await prisma.leadContract.findMany({where:{tenantId:scope.tenantId,leadId:scope.leadId,provider:MANUAL_PROVIDER},orderBy:{createdAt:'desc'},take:60});
  const batches=new Map<string,Promise<string[]>>();
  const items=await Promise.all(rows.map(async row=>{
    const a=await artifact(scope,row.id),original=await storedPdf(scope,row.id,'original'),signed=await storedPdf(scope,row.id,'signed');
    const batchId=a.batchId!;
    if(!batches.has(batchId))batches.set(batchId,signingBatchMetadata(scope,batchId).then(drafts=>drafts.map(d=>d.id)));
    const expectedIds=await batches.get(batchId)!;
    return {id:row.id,batchId,expectedIds,name:a.name,conversationId:row.conversationId,status:row.status,originalId:original?.id||null,originalHash:original?.hash||null,signedId:signed?.id||null,sentAt:row.sentAt?.toISOString()||null};
  }));
  return {enabled,items};
}
export async function prepareSigning(scope:Scope,input:{batchId:string;draftId:string},revalidate:()=>Promise<boolean>){
  if(!await signingEnabled(scope))throw new DraftError('not_ready');
  const b=await batch(scope,input.batchId,'prepare'),d=b.selected.find(x=>x.id===input.draftId);
  if(!d)throw new DraftError('invalid');
  const cfg=storage(),bytes=await readAttachmentObject(cfg,{key:draftObjectKey(scope.tenantId,d.id),maxBytes:4*1024*1024});
  const template=await readClosingTemplate(scope.tenantId,d.templateId);
  if(!bytes||bytes.length!==d.bytes||sha(bytes)!==d.sha256||!template||sha(template.bytes)!==d.templateSha256)throw new DraftError('changed');
  const token=await zapSignApiToken(scope.tenantId);
  if(!token||!await revalidate()||!await signingEnabled(scope))throw new DraftError('not_ready');
  await prisma.$transaction(async tx=>{
    const locked=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM conversations WHERE id=${b.c.conversationId} AND tenant_id=${scope.tenantId} AND lead_id=${scope.leadId} AND channel='whatsapp' FOR UPDATE`;
    if(locked.length!==1)throw new DraftError('changed');
    const others=await tx.leadContract.findMany({where:{tenantId:scope.tenantId,conversationId:b.c.conversationId},select:{id:true,provider:true}});
    if(others.some(r=>r.provider!==MANUAL_PROVIDER||!b.selected.some(a=>a.id===r.id))||others.some(r=>r.id===d.id))throw new DraftError('changed');
    await tx.leadContract.create({data:{id:d.id,tenantId:scope.tenantId,leadId:scope.leadId,conversationId:b.c.conversationId,checklistId:b.c.checklistId,provider:MANUAL_PROVIDER,status:'gojus_creating'}});
    await tx.auditLog.create({data:{tenantId:scope.tenantId,userId:scope.userId,entityType:'lead',entityId:scope.leadId,action:'gojus.signing_creation_claimed',metadata:{batchId:input.batchId,draftId:d.id,hash:d.sha256}}});
  });
  // Exactly one POST per draft. If transport is ambiguous, do not retry creation.
  try{
    if(!await revalidate()||!await signingEnabled(scope))throw new DraftError('changed');
    const response=await fetch(ZAPSIGN_API_BASE+'/docs/',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(uploadBody({id:d.id,name:d.name,signer:b.signer,base64:Buffer.from(bytes).toString('base64')})),redirect:'error',signal:AbortSignal.timeout(20000)});
    const raw=response.ok?await response.json().catch(()=>null):null;
    if(typeof raw?.token!=='string'||!/^[A-Za-z0-9-]{8,80}$/.test(raw.token))throw new DraftError('unavailable');
    const updated=await prisma.leadContract.updateMany({where:{id:d.id,tenantId:scope.tenantId,status:'gojus_creating'},data:{providerDocToken:raw.token,status:'gojus_prepared'}});
    if(updated.count!==1)throw new DraftError('changed');
  }catch{
    await prisma.leadContract.updateMany({where:{id:d.id,tenantId:scope.tenantId,status:'gojus_creating'},data:{status:'gojus_uncertain'}});
    throw new DraftError('unavailable');
  }
  return signingView(scope);
}
export async function refreshSigning(scope:Scope,id:string,revalidate:()=>Promise<boolean>){
  if(!await signingEnabled(scope))throw new DraftError('not_ready');
  const row=await contract(scope,id),a=await artifact(scope,id);
  if(row.conversationId!==a.conversationId||!['gojus_prepared','gojus_review','gojus_released','gojus_signed'].includes(row.status))throw new DraftError('invalid');
  const state=await stateOf(scope,row);
  if(!await revalidate()||!await signingEnabled(scope))throw new DraftError('changed');
  if(state.status==='refused'){
    await prisma.leadContract.updateMany({where:{id,tenantId:scope.tenantId,status:row.status},data:{status:'gojus_refused'}});return signingView(scope);
  }
  if(!state.original||!state.signUrl||state.status==='unknown')throw new DraftError('unavailable');
  if(state.status==='signed'&&row.status!=='gojus_released'&&row.status!=='gojus_signed')throw new DraftError('changed');
  const original=await readPdf(state.original);
  if(!await revalidate()||!await signingEnabled(scope))throw new DraftError('changed');
  await keepPdf(scope,row,'original',original);
  if(state.status==='pending'&&row.status==='gojus_prepared')await prisma.leadContract.updateMany({where:{id,tenantId:scope.tenantId,status:'gojus_prepared'},data:{status:'gojus_review',signUrl:state.signUrl}});
  if(state.status==='signed'&&state.signed&&row.status==='gojus_released'){
    const signed=await readPdf(state.signed);
    if(!await revalidate()||!await signingEnabled(scope))throw new DraftError('changed');
    await keepPdf(scope,row,'signed',signed);
    await prisma.leadContract.updateMany({where:{id,tenantId:scope.tenantId,status:'gojus_released'},data:{status:'gojus_signed',signedAt:new Date()}});
  }
  return signingView(scope);
}
export async function releaseSigning(scope:Scope,input:{batchId:string;approvals:Array<{draftId:string;hash:string}>},revalidate:()=>Promise<boolean>){
  if(!await signingEnabled(scope))throw new DraftError('not_ready');
  const b=await batch(scope,input.batchId,'existing');
  if(input.approvals.length!==b.selected.length||new Set(input.approvals.map(a=>a.draftId)).size!==b.selected.length)throw new DraftError('invalid');
  const rows=await Promise.all(b.selected.map(async d=>{
    const row=await contract(scope,d.id),original=await storedPdf(scope,d.id,'original');
    const bytes=original?await readAttachmentObject(storage(),{key:original.objectKey,maxBytes:MAX_SIGNING_PDF_BYTES}):null;
    if(!original||!bytes||sha(bytes)!==original.hash||!safeSignerUrl(row.signUrl))throw new DraftError('changed');
    return {id:d.id,status:row.status,originalHash:original.hash,approvedHash:input.approvals.find(a=>a.draftId===d.id)?.hash};
  }));
  if(!releaseReady(rows)||!await revalidate()||!await signingEnabled(scope))throw new DraftError('changed');
  await prisma.$transaction(async tx=>{
    for(const row of rows){
      const updated=await tx.leadContract.updateMany({where:{id:row.id,tenantId:scope.tenantId,leadId:scope.leadId,provider:MANUAL_PROVIDER,status:'gojus_review'},data:{status:'gojus_released'}});
      if(updated.count!==1)throw new DraftError('changed');
    }
    await tx.auditLog.create({data:{tenantId:scope.tenantId,userId:scope.userId,entityType:'lead',entityId:scope.leadId,action:'gojus.signing_links_released',metadata:{batchId:input.batchId,files:rows.map(r=>({id:r.id,hash:r.originalHash}))}}});
  });
  return signingView(scope);
}

export async function sendSigningLink(scope:Scope,id:string,revalidate:()=>Promise<boolean>){
  if(!await signingEnabled(scope))throw new DraftError('not_ready');
  const row=await contract(scope,id),a=await artifact(scope,id);
  if(row.status!=='gojus_released'||!a.batchId||row.conversationId!==a.conversationId)throw new DraftError('invalid');
  if(row.sentAt)return {...await signingView(scope),delivery:'sent'};
  const current=await batch(scope,a.batchId,'existing');
  if(!current.selected.some(d=>d.id===id))throw new DraftError('changed');
  const approved=await prisma.auditLog.findFirst({where:{tenantId:scope.tenantId,entityType:'lead',entityId:scope.leadId,action:'gojus.signing_links_released',metadata:{path:['batchId'],equals:a.batchId}},select:{metadata:true}});
  const approval=z.object({batchId:uuid,files:z.array(z.object({id:uuid,hash:hex})).min(1).max(6)}).safeParse(approved?.metadata);
  const original=await storedPdf(scope,id,'original');
  const state=await stateOf(scope,row);
  if(!approval.success||!original||!approval.data.files.some(f=>f.id===id&&f.hash===original.hash)||state.status!=='pending'||!state.original||!state.signUrl||state.signUrl!==safeSignerUrl(row.signUrl)||sha(await readPdf(state.original))!==original.hash)throw new DraftError('changed');
  if(!await revalidate()||!await signingEnabled(scope))throw new DraftError('changed');
  const result=await enqueueAndDispatchWhatsAppTextMessage({tenantId:scope.tenantId,conversationId:row.conversationId,requestedByUserId:scope.userId,idempotencyKey:'gojus-reviewed-signing:'+id,text:'Olá! Confira o documento e, se estiver tudo correto, assine pelo link abaixo. Em caso de dúvida, fale com nossa equipe.\n\n'+state.signUrl});
  if(result.status==='sent')await prisma.leadContract.updateMany({where:{id,tenantId:scope.tenantId,leadId:scope.leadId,status:'gojus_released',sentAt:null},data:{sentAt:new Date()}});
  await prisma.auditLog.create({data:{tenantId:scope.tenantId,userId:scope.userId,entityType:'lead',entityId:scope.leadId,action:'gojus.signing_link_delivery',metadata:{draftId:id,status:result.status,messageId:result.messageId}}});
  return {...await signingView(scope),delivery:result.status};
}

/** The final bundle may only use the exact released batch and received signed PDFs. */
export async function reviewedSignedSources(scope:Scope,batchId:string){
  if(!await signingEnabled(scope))throw new DraftError('not_ready');
  const b=await batch(scope,batchId,'existing');
  const releases=await prisma.auditLog.findMany({where:{tenantId:scope.tenantId,entityType:'lead',entityId:scope.leadId,action:'gojus.signing_links_released',metadata:{path:['batchId'],equals:batchId}},take:2,select:{metadata:true}});
  const approval=z.object({batchId:uuid,files:z.array(z.object({id:uuid,hash:hex})).min(1).max(6)}).safeParse(releases[0]?.metadata);
  if(releases.length!==1||!approval.success||approval.data.batchId!==batchId||approval.data.files.length!==b.selected.length||new Set(approval.data.files.map(f=>f.id)).size!==b.selected.length)throw new DraftError('changed');
  const signed=await Promise.all(b.selected.map(async d=>{
    const row=await contract(scope,d.id);
    if(row.conversationId!==b.c.conversationId||row.checklistId!==b.c.checklistId||row.status!=='gojus_signed'||!row.signedAt||!row.providerDocToken)throw new DraftError('not_ready');
    const original=await storedPdf(scope,d.id,'original'),file=await storedPdf(scope,d.id,'signed');
    if(!original||!file||original.conversationId!==b.c.conversationId||file.conversationId!==b.c.conversationId||!approval.data.files.some(f=>f.id===d.id&&f.hash===original.hash))throw new DraftError('changed');
    return {...file,draftId:d.id,mimeType:'application/pdf'};
  }));
  return {conversationId:b.c.conversationId,checklistId:b.c.checklistId,revision:b.c.revision,sourceManifest:b.manifest.fingerprint,caseFiles:b.manifest.files,signed};
}
