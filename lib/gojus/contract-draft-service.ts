import 'server-only';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {prisma} from '@/lib/prisma';
import {closingDocuments,readClosingTemplate,DOCX_MIME} from '@/lib/closing-documents/store';
import {closingFieldFor,cleanTemplateName,longDate,CLOSING_MAX_BYTES} from '@/lib/closing-documents/rules';
import {docxPlaceholders,fillDocx} from '@/lib/closing-documents/docx';
import {leadCpfSummary,revealLeadCpf} from '@/lib/leads/cpf';
import {formatCpf,validCpfOrNull} from '@/lib/leads/cpf-rules';
import {resolveAttachmentStorage,createAttachmentUploadUrl,createAttachmentDownloadUrl,deleteAttachmentObject,attachmentObjectExists} from '@/lib/storage/attachment-storage';
import {contractDraftPlan,draftValues,DRAFT_TTL_MS,DRAFT_TOTAL_MAX,type DraftSituation} from './contract-draft-rules';
import {selectLatestCaseFiles} from './bundle-selection';
import {backupCutoff} from '@/lib/storage/attachment-retention';

const ACTION='gojus.contract_draft_generated';
const sha=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const idPattern=/^[A-Za-z0-9_-]{1,100}$/;
export const artifactSchema=z.object({conversationId:z.string().regex(idPattern),templateId:z.string().regex(idPattern),name:z.string().min(1).max(90),bytes:z.number().int().positive().max(CLOSING_MAX_BYTES),sha256:z.string().regex(/^[a-f0-9]{64}$/),templateSha256:z.string().regex(/^[a-f0-9]{64}$/),expiresAt:z.string().datetime(),batchId:z.string().uuid().optional(),situation:z.enum(['adult','minor','rogo']).optional(),checklistId:z.string().regex(idPattern).optional(),checklistRevision:z.string().datetime().optional(),sourceManifest:z.string().regex(/^[a-f0-9]{64}$/).optional(),signerBinding:z.string().regex(/^[a-f0-9]{64}$/).optional()}).strict();
export const draftRequest=z.object({conversationId:z.string().regex(idPattern),situation:z.enum(['adult','minor','rogo']),templateIds:z.array(z.string().regex(idPattern)).min(1).max(6),values:z.record(z.string(),z.string().max(500)),confirmed:z.literal(true)}).strict();
export type Scope={tenantId:string;leadId:string;userId:string};
type DraftInput=z.infer<typeof draftRequest>;
export class DraftError extends Error{constructor(public code:'not_ready'|'invalid'|'changed'|'unavailable'){super(code);}}
function storageForDrafts(){
  // Only the established one-day temporary prefix, with explicit verification
  // of its lifecycle before enabling this separate draft feature.
  if(process.env.GOJUS_MANUAL_CONTRACT_DRAFT_ENABLED!=='1'||process.env.GOJUS_PDF_R2_LIFECYCLE_VERIFIED!=='1')return null;
  const storage=resolveAttachmentStorage();return storage.ready?storage.config:null;
}
export function draftEnabled(){return storageForDrafts()!==null;}
export function signerBinding(scope:Scope,name:string|null|undefined,cpf:unknown){
  const key=process.env.INTEGRATION_SECRET_KEY;const valid=validCpfOrNull(cpf);
  if(!key||key.trim().length<16||!name?.trim()||!valid)return null;
  return createHmac('sha256',key).update(JSON.stringify(['gojus-signing-v1',scope.tenantId,scope.leadId,name.normalize('NFC').trim().replace(/\s+/g,' ').toUpperCase(),valid])).digest('hex');
}
export function draftObjectKey(tenantId:string,id:string){
  if(!idPattern.test(tenantId)||!/^[a-f0-9-]{36}$/.test(id))throw new DraftError('invalid');
  return `flip-pdf-temp/${tenantId}/${id}.docx`;
}
export async function caseInfo(scope:Scope){
  const lead=await prisma.lead.findFirst({where:{id:scope.leadId,tenantId:scope.tenantId},select:{id:true,name:true,email:true,phone:true,state:true,city:true}});
  if(!lead)throw new DraftError('invalid');
  const conversations=await prisma.conversation.findMany({where:{tenantId:scope.tenantId,leadId:scope.leadId,channel:'whatsapp'},select:{id:true},take:31});
  if(conversations.length>30)throw new DraftError('invalid');
  const cases=await prisma.conversationDocumentCase.findMany({where:{tenantId:scope.tenantId,conversationId:{in:conversations.map(c=>c.id)}},select:{conversationId:true,checklistId:true}});
  const checklists=await prisma.documentChecklist.findMany({where:{tenantId:scope.tenantId,enabled:true,id:{in:cases.map(c=>c.checklistId)}},select:{id:true,name:true,updatedAt:true}});
  const settings=await closingDocuments(scope.tenantId);
  if(!settings.ready||!settings.storageReady)throw new DraftError('not_ready');
  const choices=cases.flatMap(c=>{const list=checklists.find(l=>l.id===c.checklistId);return list?[{conversationId:c.conversationId,checklistId:list.id,name:list.name,revision:list.updatedAt.toISOString()}]:[];});
  return {lead,choices,templates:settings.templates};
}
export async function contractDocumentManifest(scope:Scope,conversationId:string,checklistId:string){
  const checklist=await prisma.documentChecklist.findFirst({where:{id:checklistId,tenantId:scope.tenantId,enabled:true},select:{items:true}});
  if(!checklist||!Array.isArray(checklist.items)||!checklist.items.length||checklist.items.length>30)throw new DraftError('not_ready');
  const keys=checklist.items.flatMap(i=>i&&typeof i==='object'&&!Array.isArray(i)&&typeof i.key==='string'?[i.key]:[]);
  if(keys.length!==checklist.items.length||new Set(keys).size!==keys.length)throw new DraftError('invalid');
  const rows=await prisma.leadDocument.findMany({where:{tenantId:scope.tenantId,leadId:scope.leadId,conversationId,checklistId,itemKey:{in:keys}},select:{itemKey:true,messageId:true,status:true},take:301});
  if(rows.length>300)throw new DraftError('not_ready');
  const ids=[...new Set(rows.map(r=>r.messageId))];
  const messages=await prisma.message.findMany({where:{tenantId:scope.tenantId,conversationId,direction:'inbound',id:{in:ids}},select:{id:true,createdAt:true,providerTimestamp:true}});
  const times=new Map(messages.map(m=>[m.id,m.providerTimestamp||m.createdAt]));
  if(ids.some(id=>!times.has(id)))throw new DraftError('invalid');
  const selected=selectLatestCaseFiles(keys,rows.map(r=>({...r,createdAt:times.get(r.messageId)!})));
  if(!selected)throw new DraftError('not_ready');
  const files=await prisma.chatAttachment.findMany({where:{tenantId:scope.tenantId,conversationId,clientMessageId:{in:selected},status:'ready',expiresAt:{gt:new Date()},createdAt:{gt:backupCutoff(new Date())}},select:{id:true,clientMessageId:true,objectKey:true,mimeType:true,sizeBytes:true}});
  if(files.length!==selected.length||new Set(files.map(f=>f.clientMessageId)).size!==selected.length||
    files.some(f=>f.objectKey!==`tenants/${scope.tenantId}/whatsapp/${f.id}`||!['application/pdf','image/jpeg','image/png'].includes(f.mimeType)||f.sizeBytes<=0))throw new DraftError('not_ready');
  const items=checklist.items;
  const ordered=selected.map((id,index)=>{const file=files.find(f=>f.clientMessageId===id)!;const item=items[index];const label=item&&typeof item==='object'&&!Array.isArray(item)&&typeof item.label==='string'?item.label.slice(0,120):'Documento '+(index+1);return {...file,label};});
  return {files:ordered,fingerprint:createHash('sha256').update(JSON.stringify(ordered)).digest('hex')};
}
export async function currentDrafts(scope:Scope){
  const rows=await prisma.auditLog.findMany({where:{tenantId:scope.tenantId,entityType:'lead',entityId:scope.leadId,action:ACTION,createdAt:{gte:new Date(Date.now()-DRAFT_TTL_MS)}},orderBy:{createdAt:'desc'},take:60,select:{id:true,metadata:true,createdAt:true}});
  return rows.flatMap(row=>{const item=artifactSchema.safeParse(row.metadata);return item.success&&Date.parse(item.data.expiresAt)>Date.now()?[{id:row.id,...item.data,createdAt:row.createdAt.toISOString()}]:[];});
}
export async function contractDraftView(scope:Scope){
  if(!storageForDrafts())throw new DraftError('not_ready');
  const data=await caseInfo(scope);
  const cpf=await leadCpfSummary(scope.tenantId,scope.leadId);
  return {cases:data.choices.map(c=>({conversationId:c.conversationId,name:c.name,plans:Object.fromEntries((['adult','minor','rogo'] as DraftSituation[]).map(s=>[s,contractDraftPlan(data.templates,c.checklistId,s)]))})),lead:{name:data.lead.name,email:data.lead.email,phone:data.lead.phone,state:data.lead.state,city:data.lead.city,cpfMasked:cpf.masked},drafts:await currentDrafts(scope)};
}
export async function getDraftDownload(scope:Scope,id:string){
  const storage=storageForDrafts();if(!storage)return null;
  const row=(await currentDrafts(scope)).find(r=>r.id===id);
  if(!row||!await attachmentObjectExists(storage,{key:draftObjectKey(scope.tenantId,id),sizeBytes:row.bytes}))return null;
  await prisma.auditLog.create({data:{tenantId:scope.tenantId,userId:scope.userId,entityType:'lead',entityId:scope.leadId,action:'gojus.contract_draft_downloaded',metadata:{artifactId:id}}});
  return createAttachmentDownloadUrl(storage,{key:draftObjectKey(scope.tenantId,id),downloadName:row.name});
}
export async function generateContractDrafts(scope:Scope,input:DraftInput,revalidate:()=>Promise<boolean>){
  const storage=storageForDrafts();if(!storage)throw new DraftError('not_ready');
  const data=await caseInfo(scope);
  const c=data.choices.find(v=>v.conversationId===input.conversationId);
  if(!c)throw new DraftError('invalid');
  const plan=contractDraftPlan(data.templates,c.checklistId,input.situation);
  if(!plan.ready||JSON.stringify(plan.templates.map(t=>t.id))!==JSON.stringify(input.templateIds))throw new DraftError('changed');
  const manifest=(await contractDocumentManifest(scope,c.conversationId,c.checklistId)).fingerprint;
  const trusted:Record<string,string|null>={'TESE':c.name,'DATA':longDate(new Date())};
  if(plan.fields.includes('CPF')){
    const cpf=await revealLeadCpf({tenantId:scope.tenantId,leadId:scope.leadId,userId:scope.userId});
    trusted.CPF=cpf?formatCpf(cpf):null;
  }
  const values=draftValues(plan.fields,input.values,trusted);
  if(!values)throw new DraftError('invalid');
  const batchId=randomUUID();
  const binding=input.situation==='adult'?signerBinding(scope,values['NOME COMPLETO'],values.CPF):null;
  const rendered=[];
  let total=0;
  for(const t of plan.templates){
    const f=await readClosingTemplate(scope.tenantId,t.id);
    if(!f||f.kind!=='docx')throw new DraftError('changed');
    const markers=docxPlaceholders(f.bytes);
    if(!markers.known.length||markers.unknown.length||markers.known.some(k=>!values[closingFieldFor(k)!.key]))throw new DraftError('changed');
    const out=fillDocx(f.bytes,values);
    if(out.missing.length||docxPlaceholders(out.bytes).known.length||docxPlaceholders(out.bytes).unknown.length)throw new DraftError('invalid');
    total+=out.bytes.byteLength;
    if(out.bytes.byteLength>CLOSING_MAX_BYTES||total>DRAFT_TOTAL_MAX)throw new DraftError('invalid');
    rendered.push({id:randomUUID(),templateId:t.id,name:cleanTemplateName(t.name).slice(0,80)+'.docx',bytes:out.bytes,sha256:sha(out.bytes),templateSha256:sha(f.bytes)});
  }
  const uploaded:string[]=[];
  const expiresAt=new Date(Date.now()+DRAFT_TTL_MS).toISOString();
  try{
    for(const file of rendered){
      const key=draftObjectKey(scope.tenantId,file.id);uploaded.push(key);
      const response=await fetch(createAttachmentUploadUrl(storage,{key,contentType:DOCX_MIME,contentLength:file.bytes.byteLength}),{method:'PUT',headers:{'Content-Type':DOCX_MIME,'Content-Length':String(file.bytes.byteLength)},body:Buffer.from(file.bytes),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
      if(!response.ok||!await attachmentObjectExists(storage,{key,sizeBytes:file.bytes.byteLength}))throw new DraftError('unavailable');
    }
    if(!await revalidate()||!draftEnabled())throw new DraftError('changed');
    const latest=await caseInfo(scope);
    const current=latest.choices.find(v=>v.conversationId===c.conversationId);
    if(!current||current.checklistId!==c.checklistId||current.revision!==c.revision||JSON.stringify(contractDraftPlan(latest.templates,c.checklistId,input.situation))!==JSON.stringify(plan))throw new DraftError('changed');
    if((await contractDocumentManifest(scope,c.conversationId,c.checklistId)).fingerprint!==manifest)throw new DraftError('changed');
    // No PII values, credentials, storage links or raw documents in audit.
    await prisma.auditLog.createMany({data:rendered.map(f=>({id:f.id,tenantId:scope.tenantId,userId:scope.userId,entityType:'lead',entityId:scope.leadId,action:ACTION,metadata:{conversationId:c.conversationId,templateId:f.templateId,name:f.name,bytes:f.bytes.byteLength,sha256:f.sha256,templateSha256:f.templateSha256,expiresAt,batchId,situation:input.situation,checklistId:c.checklistId,checklistRevision:c.revision,sourceManifest:manifest,...(binding?{signerBinding:binding}:{})}}))});
  }catch(error){
    await Promise.allSettled(uploaded.map(key=>deleteAttachmentObject(storage,{key})));
    throw error;
  }
  return {drafts:await currentDrafts(scope)};
}
