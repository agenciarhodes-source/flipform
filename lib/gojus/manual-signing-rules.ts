/** The manual pilot is explicitly scoped to one authorized company. */
export function manualSigningTenantEnabled(tenantId:string,env:Readonly<Record<string,string|undefined>>=process.env){
  return env.GOJUS_MANUAL_SIGNING_ENABLED==='1'&&!!tenantId&&env.GOJUS_MANUAL_SIGNING_TENANT_ID===tenantId;
}
export const MANUAL_PROVIDER='zapsign_gojus_manual';
export const SIGNING_STATUSES=['gojus_creating','gojus_prepared','gojus_review','gojus_released','gojus_signed','gojus_refused','gojus_uncertain'] as const;
export const MAX_SIGNING_PDF_BYTES=20*1024*1024;
const tokenPattern=/^[A-Za-z0-9-]{8,80}$/;
export function safeSignerUrl(value:unknown){
  if(typeof value!=='string')return null;
  try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='app.zapsign.com.br'&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/verificar\/[A-Za-z0-9-]{8,80}\/?$/.test(u.pathname)?u.href:null;}catch{return null;}
}
export function safeSigningPdfUrl(value:unknown){
  if(typeof value!=='string'||value.length>8192)return null;
  try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='zapsign.s3.amazonaws.com'&&!u.port&&!u.username&&!u.password&&!u.hash&&u.pathname.toLowerCase().endsWith('.pdf')?u.href:null;}catch{return null;}
}
export function signingDocState(body:unknown,id:string,token:string){
  if(!body||typeof body!=='object')return null;
  const r=body as Record<string,unknown>;
  if(!tokenPattern.test(token)||r.token!==token||r.external_id!==id||!Array.isArray(r.signers)||r.signers.length!==1||!r.signers[0]||typeof r.signers[0]!=='object')return null;
  const signer=r.signers[0] as Record<string,unknown>;
  if(typeof signer.name!=='string'||!signer.name.trim()||signer.name.length>500)return null;
  if(!['pending','signed','refused'].includes(String(r.status)))return null;
  const signUrl=safeSignerUrl(signer.sign_url);
  const original=safeSigningPdfUrl(r.original_file);
  const signed=safeSigningPdfUrl(r.signed_file);
  return {status:r.status==='refused'||signer.status==='refused'?'refused':r.status==='signed'&&signer.status==='signed'?'signed':r.status==='pending'?'pending':'unknown',signUrl,original,signed,signerName:signer.name};
}
export function uploadBody(input:{id:string;name:string;signer:string;base64:string}){
  return {name:input.name.slice(0,100),base64_docx:input.base64,external_id:input.id,lang:'pt-br',disable_signer_emails:true,folder_path:'/flipform/gojus-manual/',signers:[{name:input.signer,lock_name:true,require_cpf:true,send_automatic_email:false,send_automatic_whatsapp:false,send_automatic_whatsapp_signed_file:false}]};
}
type Draft={id:string;batchId?:string;situation?:string;checklistId?:string;checklistRevision?:string;sourceManifest?:string;conversationId:string;templateId:string;sha256:string;templateSha256:string};
export function selectSigningBatch<T extends Draft>(rows:readonly T[],input:{batchId:string;conversationId:string;checklistId:string;revision:string;manifest:string;templateIds:readonly string[]}){
  const selected=rows.filter(r=>r.batchId===input.batchId&&r.conversationId===input.conversationId);
  if(!selected.length||selected.length!==input.templateIds.length||selected.length>6||new Set(selected.map(r=>r.id)).size!==selected.length||new Set(selected.map(r=>r.templateId)).size!==selected.length||new Set(input.templateIds).size!==input.templateIds.length)return null;
  if(selected.some(r=>r.situation!=='adult'||r.checklistId!==input.checklistId||r.checklistRevision!==input.revision||r.sourceManifest!==input.manifest||!input.templateIds.includes(r.templateId)))return null;
  return input.templateIds.map(id=>selected.find(r=>r.templateId===id)!);
}
export function releaseReady(rows:readonly {status:string;originalHash:string|null;approvedHash?:string}[]){
  return rows.length>0&&rows.every(r=>r.status==='gojus_review'&&!!r.originalHash&&/^[a-f0-9]{64}$/.test(r.originalHash)&&r.originalHash===r.approvedHash);
}

/** Expiry applies to opening a new provider document, not to reviewing one already prepared. */
export function signingBatchUsable(rows:readonly {id:string;expiresAt:string}[],phase:'prepare'|'existing',providerIds:readonly string[],now=Date.now()){
  if(!rows.length||rows.length>6||new Set(rows.map(r=>r.id)).size!==rows.length)return false;
  if(phase==='prepare')return rows.every(r=>Date.parse(r.expiresAt)>now);
  return providerIds.length===rows.length&&new Set(providerIds).size===rows.length&&rows.every(r=>providerIds.includes(r.id));
}
export function reviewedBatchApprovals(expectedIds:readonly string[],items:readonly {id:string;status:string;originalHash:string|null;originalId:string|null}[],checked:Readonly<Record<string,string>>){
  if(!expectedIds.length||expectedIds.length>6||new Set(expectedIds).size!==expectedIds.length||items.length!==expectedIds.length||new Set(items.map(i=>i.id)).size!==items.length)return null;
  const approvals=expectedIds.map(draftId=>({draftId,hash:checked[draftId]||''}));
  if(!approvals.every(a=>{const i=items.find(i=>i.id===a.draftId);return !!i&&i.status==='gojus_review'&&!!i.originalId&&!!i.originalHash&&/^[a-f0-9]{64}$/.test(a.hash)&&a.hash===i.originalHash;}))return null;
  return approvals;
}
