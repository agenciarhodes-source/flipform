import {NextResponse} from 'next/server';
import {withPermission} from '@/lib/rbac-server';
import {prisma} from '@/lib/prisma';
import {closeGoJusAdmission} from '@/lib/gojus/login-admission';
import {trustedPdfHeaders} from '@/lib/gojus/worker-transport';
import {pilotStopConfig,issuePilotStopClaim} from '@/workers/browser/pilot-policy.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=120;
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const denied=()=>json({error:'not_found'},404);
const workerUrl='https://flip-browser-staging.vercel.app/api/login-pilot-stop';

export const POST=withPermission('INTEGRATIONS_EDIT',async(req,session)=>{
  if(session.role!=='developer'||session.globalRole!=='platform_admin'||!session.userId||!session.tenantId)return denied();
  if(process.env.VERCEL!=='1'||process.env.VERCEL_ENV!=='production'||!/^flipform-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(process.env.VERCEL_URL||'')||
    req.nextUrl.hostname!==process.env.VERCEL_URL||req.nextUrl.protocol!=='https:'||req.nextUrl.search||
    req.headers.get('origin')!==req.nextUrl.origin||req.body!==null||req.headers.has('transfer-encoding')||
    (req.headers.has('content-length')&&req.headers.get('content-length')!=='0'))return denied();
  // Closing admissions must not depend on the worker configuration or its availability.
  const gateClosed=await closeGoJusAdmission({tenantId:session.tenantId,userId:session.userId});
  let stopPassesOk=false;
  let stopped=0;
  try{
    const config=pilotStopConfig(process.env,req.nextUrl.hostname);
    const transport=config&&trustedPdfHeaders({workerToken:config.token,oidcToken:req.headers.get('x-vercel-oidc-token'),vercelRuntime:true});
    if(config&&transport){
      const response=await fetch(workerUrl,{method:'POST',headers:transport,body:JSON.stringify(issuePilotStopClaim(config.key)),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(90000)});
      if(response.ok&&response.headers.get('content-type')?.split(';')[0]==='application/json'&&response.body){
        const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
        try{
          for(;;){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>1024)throw Error('limit');chunks.push(item.value);}
        }finally{await reader.cancel().catch(()=>undefined);}
        const data=JSON.parse(Buffer.concat(chunks,size).toString('utf8'));
        if(data.ok===true&&data.failed===0&&Number.isSafeInteger(data.stopped)&&data.stopped>=0&&data.stopped<=200){stopPassesOk=true;stopped=data.stopped;}
      }else await response.body?.cancel().catch(()=>undefined);
    }
  }catch{/* Preserve gate closure even when stopping is unavailable. */}
  let audited=false;
  try{
    await prisma.auditLog.create({data:{tenantId:session.tenantId,userId:session.userId,entityType:'gojus_pilot',entityId:'global-staging',action:'gojus.pilot.emergency_stop',metadata:{gateClosed,stopPassesOk,stopped}}});
    audited=true;
  }catch{/* Do not reopen the gate if audit storage is unavailable. */}
  const ok=gateClosed&&stopPassesOk&&audited;
  return json({ok,gateClosed,stopPassesOk,stopped,audited,verificationRequired:true},ok?200:503);
});
