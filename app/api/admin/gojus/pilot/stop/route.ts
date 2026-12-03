import {NextResponse} from 'next/server';
import {emptyPilotPost} from '@/workers/browser/pilot-request.mjs';
import {withPlatformAdmin} from '@/lib/auth';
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

export const POST=withPlatformAdmin(async(req,session)=>{
  if(session.role!=='platform_admin'||session.globalRole!=='platform_admin'||!session.userId||session.tenantId)return denied();
  // Fixed reason codes only, never request headers, credentials or session data.
  const rejected=(reason:'mfa'|'environment'|'origin'|'body'|'actor')=>{
    if(process.env.VERCEL==='1'&&process.env.VERCEL_ENV==='production'&&/^flipform-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(process.env.VERCEL_URL||''))console.warn('gojus.pilot.stop.rejected',reason);
    return denied();
  };
  const now=Math.floor(Date.now()/1000),mfa=session.mfaVerifiedAt;
  if(typeof mfa!=='number'||!Number.isSafeInteger(mfa)||mfa<=0||mfa>now+60||now-mfa>900)return rejected('mfa');
  if(process.env.VERCEL!=='1'||process.env.VERCEL_ENV!=='production'||!/^flipform-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(process.env.VERCEL_URL||'')||
    req.nextUrl.hostname!==process.env.VERCEL_URL||req.nextUrl.protocol!=='https:')return rejected('environment');
  if(req.nextUrl.search||req.headers.get('origin')!==req.nextUrl.origin)return rejected('origin');
  if(!await emptyPilotPost(req))return rejected('body');
  // The separate administrator must have a current MFA-enabled account. No developer grant is required.
  try{
    const actor=await prisma.user.findUnique({where:{id:session.userId},select:{globalRole:true,mfaEnabledAt:true,sessionVersion:true}});
    if(actor?.globalRole!=='platform_admin'||!actor.mfaEnabledAt||actor.sessionVersion!==(session.sv??0))return rejected('actor');
  }catch{return rejected('actor');}
  // Closing admissions must not depend on tenant existence, worker availability or audit storage.
  const gateClosed=await closeGoJusAdmission({userId:session.userId});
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
    // The pilot is a staging-only fixture; never attach a global stop to an arbitrary customer.
    const qa=await prisma.tenant.findUnique({where:{slug:'gojus-qa'},select:{id:true}});
    if(qa){
      await prisma.auditLog.create({data:{tenantId:qa.id,userId:session.userId,entityType:'gojus_pilot',entityId:'global-staging',action:'gojus.pilot.emergency_stop',metadata:{gateClosed,stopPassesOk,stopped}}});
      audited=true;
    }
  }catch{/* Do not reopen the gate if audit storage is unavailable. */}
  const ok=gateClosed&&stopPassesOk&&audited;
  return json({ok,gateClosed,stopPassesOk,stopped,audited,verificationRequired:true},ok?200:503);
});
