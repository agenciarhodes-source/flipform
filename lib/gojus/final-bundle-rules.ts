import {GOJUS_INPUT_LIMIT,GOJUS_OUTPUT_LIMIT} from './bundle-selection';
export type ReviewedSource={id:string;objectKey:string;mimeType:string;sizeBytes:number;sha256:string;kind:'case'|'signed'};
const hex=/^[a-f0-9]{64}$/;
const safeId=/^[A-Za-z0-9_-]{1,100}$/;
export function reviewedBundleEnabled(tenantId:string,env:Readonly<Record<string,string|undefined>>=process.env){
  return !!tenantId&&env.GOJUS_MANUAL_SIGNING_TENANT_ID===tenantId&&env.GOJUS_REVIEWED_BUNDLE_ENABLED==='1'&&env.GOJUS_FINAL_BUNDLE_RETENTION_VERIFIED==='1';
}
export function validReviewedSources(tenantId:string,files:readonly ReviewedSource[]){
  if(!safeId.test(tenantId)||files.length<2||files.length>36||!files.some(f=>f.kind==='case')||!files.some(f=>f.kind==='signed'))return false;
  let total=0,seenSigned=false;
  for(const f of files){
    if(f.kind!=='case'&&f.kind!=='signed')return false;
    if(f.kind==='signed')seenSigned=true;else if(seenSigned)return false;
    const prefix=f.kind==='signed'?'contracts':'whatsapp';
    if(!safeId.test(f.id)||f.objectKey!==`tenants/${tenantId}/${prefix}/${f.id}`||!hex.test(f.sha256)||!Number.isSafeInteger(f.sizeBytes)||f.sizeBytes<1)return false;
    if(f.kind==='signed'?f.mimeType!=='application/pdf':!['application/pdf','image/jpeg','image/png'].includes(f.mimeType))return false;
    total+=f.sizeBytes;
  }
  return total<=GOJUS_INPUT_LIMIT&&new Set(files.map(f=>f.id)).size===files.length&&new Set(files.map(f=>f.sha256)).size===files.length;
}
export function finalReviewMatches(input:{currentId:string;requestedId:string;currentHash:string;requestedHash:string;currentManifest:string;reviewedManifest:string;storedHash:string;size:number}){
  return input.currentId===input.requestedId&&hex.test(input.currentHash)&&input.currentHash===input.requestedHash&&input.currentHash===input.storedHash&&hex.test(input.currentManifest)&&input.currentManifest===input.reviewedManifest&&Number.isSafeInteger(input.size)&&input.size>0&&input.size<=GOJUS_OUTPUT_LIMIT;
}
