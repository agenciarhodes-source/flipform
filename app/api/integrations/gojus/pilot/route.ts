import {NextResponse} from 'next/server';
import {withPermission} from '@/lib/rbac-server';
import {tenantHasFeature} from '@/lib/billing/tenant-features';
import {admitGoJusLogin,gojusAdmissionOpen} from '@/lib/gojus/login-admission';
import {trustedPdfHeaders} from '@/lib/gojus/worker-transport';
import {pilotIssuerConfig,issuePilotClaim} from '@/workers/browser/pilot-policy.mjs';
import {acceptedResult} from '@/workers/browser/qa-policy.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=120;
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const denied=()=>json({error:'not_found'},404);
const workerUrl='https://flip-browser-staging.vercel.app/api/login-pilot';

// Only the authenticated operator can request a synthetic execution. No credentials,
// arbitrary destinations, tenant identifiers, commands or ticket values enter the request body.
export const POST=withPermission('INTEGRATIONS_EDIT',async(req,session)=>{
  const config=pilotIssuerConfig(process.env,req.nextUrl.hostname);
  if(!config||req.nextUrl.protocol!=='https:'||req.nextUrl.search||
     req.headers.get('origin')!==req.nextUrl.origin||req.body!==null||
     req.headers.has('transfer-encoding')||
     (req.headers.has('content-length')&&req.headers.get('content-length')!=='0'))return denied();
  if(session.role!=='developer'||!session.userId)return denied();
  const transport=trustedPdfHeaders({workerToken:config.token,oidcToken:req.headers.get('x-vercel-oidc-token'),vercelRuntime:process.env.VERCEL==='1'});
  if(!transport)return json({ok:false,step:'config'},503);
  try{
    if(!await tenantHasFeature(session.tenantId,'gojus_robot'))return denied();
    if(!await admitGoJusLogin(session.tenantId))return json({ok:false,step:'admission'},503);
    const claim=issuePilotClaim(config.key);
    if(!await tenantHasFeature(session.tenantId,'gojus_robot')||!await gojusAdmissionOpen())return denied();
    if(Date.now()>=claim.expiresAtMs)return denied();
    const response=await fetch(workerUrl,{method:'POST',headers:transport,body:JSON.stringify(claim),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(90000)});
    if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='application/json'||!response.body){
      await response.body?.cancel().catch(()=>undefined);
      return json({ok:false,step:'worker'},502);
    }
    const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
    try{
      for(;;){
        const item=await reader.read();if(item.done)break;
        size+=item.value.byteLength;if(size>2048)throw Error('limit');
        chunks.push(item.value);
      }
    }finally{await reader.cancel().catch(()=>undefined);}
    const data=JSON.parse(Buffer.concat(chunks,size).toString('utf8'));
    if(!acceptedResult(data)||data.vmStopped!==true)return json({ok:false,step:'result'},502);
    return json({ok:true,synthetic:true,vmStopped:true,elapsedMs:data.elapsedMs});
  }catch{return json({ok:false,step:'unavailable'},503);}
});
