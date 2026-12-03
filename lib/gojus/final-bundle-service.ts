import 'server-only';
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {prisma} from '@/lib/prisma';
import {resolveAttachmentStorage,createAttachmentDownloadUrl,createAttachmentUploadUrl,deleteAttachmentObject,type AttachmentStorageConfig} from '@/lib/storage/attachment-storage';
import {reviewedSignedSources,signingEnabled} from './manual-signing-service';
import {renderGoJusPdf,gojusPdfWorkerConfigured} from './bundle-service';
import {GOJUS_INPUT_LIMIT,GOJUS_OUTPUT_LIMIT} from './bundle-selection';
import {DraftError,type Scope} from './contract-draft-service';
import {reviewedBundleEnabled,validReviewedSources,finalReviewMatches,type ReviewedSource} from './final-bundle-rules';
const sha=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex');
const hex=z.string().regex(/^[a-f0-9]{64}$/),id=z.string().guid();
const meta=z.object({batchId:id,conversationId:z.string(),attachmentId:id,hash:hex,manifest:hex,size:z.number().int().positive().max(GOJUS_OUTPUT_LIMIT),pages:z.number().int().min(1).max(120),count:z.number().int().min(2).max(36)}).strict();
const retention=365*5*86400_000;
export const finalBundleRequest=z.discriminatedUnion('action',[
  z.object({action:z.literal('generate'),batchId:id,confirmed:z.literal(true)}).strict(),
  z.object({action:z.literal('approve'),batchId:id,attachmentId:id,hash:hex,confirmed:z.literal(true)}).strict()
]);
const keyFor=(tenant:string,attachmentId:string)=>`tenants/${tenant}/contracts/${attachmentId}`;
export async function finalBundleEnabled(scope:Scope){
  return reviewedBundleEnabled(scope.tenantId)&&gojusPdfWorkerConfigured()&&await signingEnabled(scope);
}
async function readExact(cfg:AttachmentStorageConfig,key:string,size:number,limit:number){
  if(!Number.isSafeInteger(size)||size<1||size>limit)throw new DraftError('invalid');
  const res=await fetch(createAttachmentDownloadUrl(cfg,{key}),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!res.ok||!res.body||res.headers.get('content-length')!==String(size))throw new DraftError('unavailable');
  const reader=res.body.getReader(),chunks:Uint8Array[]=[];let total=0;
  try{while(true){const item=await reader.read();if(item.done)break;total+=item.value.byteLength;if(total>size)throw new DraftError('changed');chunks.push(item.value);}}
  finally{await reader.cancel().catch(()=>undefined);}
  if(total!==size)throw new DraftError('changed');
  return Buffer.concat(chunks,total);
}
function cfg(){
  const s=resolveAttachmentStorage();if(!s.ready)throw new DraftError('not_ready');return s.config;
}
export async function finalManifest(scope:Scope,batchId:string){
  if(!await finalBundleEnabled(scope))throw new DraftError('not_ready');
  const src=await reviewedSignedSources(scope,batchId),storage=cfg();
  const sizes=[...src.caseFiles,...src.signed].map(f=>f.sizeBytes);
  if(sizes.some(s=>!Number.isSafeInteger(s)||s<=0)||sizes.reduce((a,b)=>a+b,0)>GOJUS_INPUT_LIMIT)throw new DraftError('invalid');
  const sources=[...src.caseFiles.map(f=>({...f,kind:'case' as const,expectedHash:null})),...src.signed.map(f=>({...f,kind:'signed' as const,expectedHash:f.hash}))];
  const ordered:ReviewedSource[]=[];
  // Bound parallelism and aggregate bytes (already capped above). Preserve checklist order.
  for(let i=0;i<sources.length;i+=4){
    const group=await Promise.all(sources.slice(i,i+4).map(async f=>{
      const bytes=await readExact(storage,f.objectKey,f.sizeBytes,GOJUS_INPUT_LIMIT),hash=sha(bytes);
      if(f.kind==='signed'&&(hash!==f.expectedHash||bytes.subarray(0,5).toString('ascii')!=='%PDF-'))throw new DraftError('changed');
      return {id:f.id,objectKey:f.objectKey,mimeType:f.mimeType,sizeBytes:f.sizeBytes,sha256:hash,kind:f.kind};
    }));
    ordered.push(...group);
  }
  if(!validReviewedSources(scope.tenantId,ordered))throw new DraftError('invalid');
  return {conversationId:src.conversationId,ordered,fingerprint:sha(JSON.stringify([batchId,src.conversationId,src.checklistId,src.revision,src.sourceManifest,ordered]))};
}
async function latest(scope:Scope,batchId:string){
  const row=await prisma.auditLog.findFirst({where:{tenantId:scope.tenantId,entityType:'lead',entityId:scope.leadId,action:'gojus.final_bundle_created',metadata:{path:['batchId'],equals:batchId}},orderBy:[{createdAt:'desc'},{id:'desc'}],select:{metadata:true,createdAt:true}});
  if(!row)return null;
  const m=meta.safeParse(row.metadata);if(!m.success||m.data.batchId!==batchId)throw new DraftError('changed');
  const conversation=await prisma.conversation.findFirst({where:{id:m.data.conversationId,tenantId:scope.tenantId,leadId:scope.leadId,channel:'whatsapp'},select:{id:true}});
  if(!conversation)return null;
  const a=await prisma.chatAttachment.findFirst({where:{id:m.data.attachmentId,tenantId:scope.tenantId,conversationId:conversation.id,sessionRef:'gojus-bundle:'+batchId,status:'ready',expiresAt:{gt:new Date()}},select:{objectKey:true,sizeBytes:true}});
  if(!a||a.objectKey!==keyFor(scope.tenantId,m.data.attachmentId)||a.sizeBytes!==m.data.size)return null;
  return {...m.data,createdAt:row.createdAt.toISOString()};
}
export async function finalBundleView(scope:Scope,batchId:string){
  if(!await finalBundleEnabled(scope))return {enabled:false,item:null};
  const item=await latest(scope,batchId);if(!item)return {enabled:true,item:null};
  const approved=await prisma.auditLog.findFirst({where:{tenantId:scope.tenantId,entityType:'lead',entityId:scope.leadId,action:'gojus.final_bundle_approved',metadata:{path:['attachmentId'],equals:item.attachmentId}},select:{metadata:true}});
  const approval=meta.safeParse(approved?.metadata);
  return {enabled:true,item:{...item,approvalRecorded:approval.success&&approval.data.hash===item.hash&&approval.data.manifest===item.manifest&&approval.data.batchId===batchId}};
}
export async function generateFinalBundle(scope:Scope,batchId:string,oidcToken:string|null,revalidate:()=>Promise<boolean>){
  if(!await revalidate()||!await finalBundleEnabled(scope))throw new DraftError('not_ready');
  const initial=await finalManifest(scope,batchId),storage=cfg();
  let first=true;
  const output=await renderGoJusPdf({...scope,conversationId:initial.conversationId},oidcToken,async()=>{
    if(first){first=false;return initial;}
    const current=await finalManifest(scope,batchId);
    if(current.fingerprint!==initial.fingerprint)throw new DraftError('changed');
    return current;
  },true);
  try{
    const bytes=await readExact(storage,output.key,output.size,GOJUS_OUTPUT_LIMIT);
    if(sha(bytes)!==output.hash||bytes.subarray(0,5).toString('ascii')!=='%PDF-')throw new DraftError('changed');
    if(!await revalidate()||!await finalBundleEnabled(scope))throw new DraftError('changed');
    const attachmentId=randomUUID(),key=keyFor(scope.tenantId,attachmentId);
    const metadata={batchId,conversationId:initial.conversationId,attachmentId,hash:output.hash,manifest:initial.fingerprint,size:output.size,pages:output.pages,count:output.count};
    await prisma.chatAttachment.create({data:{id:attachmentId,tenantId:scope.tenantId,conversationId:initial.conversationId,sessionRef:'gojus-bundle:'+batchId,clientMessageId:'gojus-bundle:'+attachmentId,objectKey:key,name:'Documentação completa GoJus - '+attachmentId.slice(0,8)+'.pdf',mimeType:'application/pdf',sizeBytes:output.size,status:'pending',expiresAt:new Date(Date.now()+retention)}});
    const uploaded=await fetch(createAttachmentUploadUrl(storage,{key,contentType:'application/pdf',contentLength:output.size}),{method:'PUT',headers:{'Content-Type':'application/pdf','Content-Length':String(output.size)},body:Buffer.from(bytes),redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!uploaded.ok||sha(await readExact(storage,key,output.size,GOJUS_OUTPUT_LIMIT))!==output.hash)throw new DraftError('unavailable');
    if(!await revalidate()||!await finalBundleEnabled(scope))throw new DraftError('changed');
    await prisma.$transaction(async tx=>{
      const changed=await tx.chatAttachment.updateMany({where:{id:attachmentId,tenantId:scope.tenantId,conversationId:initial.conversationId,status:'pending'},data:{status:'ready'}});
      if(changed.count!==1)throw new DraftError('changed');
      await tx.auditLog.create({data:{tenantId:scope.tenantId,userId:scope.userId,entityType:'lead',entityId:scope.leadId,action:'gojus.final_bundle_created',metadata}});
    });
    return finalBundleView(scope,batchId);
  }finally{
    // Only the newly rendered temporary presentation copy is removed.
    // A pending durable copy is reconciled by the existing attachment cleanup.
    await deleteAttachmentObject(storage,{key:output.key,fetchImpl:(url,init)=>fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(5000)})}).catch(()=>undefined);
  }
}
export async function approveFinalBundle(scope:Scope,input:{batchId:string;attachmentId:string;hash:string},revalidate:()=>Promise<boolean>){
  if(!await revalidate()||!await finalBundleEnabled(scope))throw new DraftError('not_ready');
  const item=await latest(scope,input.batchId);if(!item)throw new DraftError('invalid');
  const current=await finalManifest(scope,input.batchId);
  const storedHash=sha(await readExact(cfg(),keyFor(scope.tenantId,item.attachmentId),item.size,GOJUS_OUTPUT_LIMIT));
  if(current.conversationId!==item.conversationId||!finalReviewMatches({currentId:item.attachmentId,requestedId:input.attachmentId,currentHash:item.hash,requestedHash:input.hash,currentManifest:current.fingerprint,reviewedManifest:item.manifest,storedHash,size:item.size}))throw new DraftError('changed');
  if(!await revalidate()||!await finalBundleEnabled(scope)||(await latest(scope,input.batchId))?.attachmentId!==item.attachmentId)throw new DraftError('changed');
  const {createdAt,...metadata}=item;
  await prisma.auditLog.create({data:{tenantId:scope.tenantId,userId:scope.userId,entityType:'lead',entityId:scope.leadId,action:'gojus.final_bundle_approved',metadata}});
  return finalBundleView(scope,input.batchId);
}
