import {NextResponse} from 'next/server';
import {verifyQueryReleaseOidc} from '@/workers/browser/query-peer-oidc.mjs';
import {queryRuntimePerimeter} from '@/workers/browser/query-pilot-http.mjs';
import {readProbeJson} from '@/workers/browser/query-oidc-probe.mjs';
import {issueReservedQueryEnvelope,consumeRegisteredQueryEnvelope} from '@/lib/gojus/query-login-admission';
import {lifecycleGuardInstalled} from '@/lib/gojus/personal-account-vault';
import {prisma} from '@/lib/prisma';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=10;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const deny=()=>NextResponse.json({ok:false},{status:404,headers});
export async function POST(req:Request){
  try{
    const url=new URL(req.url);
    if(!queryRuntimePerimeter(process.env,'issuer',url.hostname)||url.protocol!=='https:'||url.search||req.headers.get('content-type')!=='application/json')return deny();
    if(!await verifyQueryReleaseOidc({env:process.env,peer:'worker',token:req.headers.get('x-flip-gojus-oidc')}))return deny();
    const body=await readProbeJson(req,16384);
    if(!body||typeof body!=='object'||Array.isArray(body)||!await lifecycleGuardInstalled(prisma))return deny();
    const scope=body.registration?.challenge?.scope;
    if(!scope||scope.tenantId!==process.env.GOJUS_PERSONAL_ACCOUNTS_PRODUCTION_TENANT_ID)return deny();
    const fields=Object.keys(body).sort().join(',');
    if(body.phase==='issue'&&fields==='phase,proof,registration'){
      const packet=await issueReservedQueryEnvelope(scope,body.proof,body.registration);
      return packet?NextResponse.json(packet,{headers}):deny();
    }
    if(body.phase==='consume'&&fields==='claim,phase,proof,registration'){
      const receipt=await consumeRegisteredQueryEnvelope(scope,body.proof,body.registration,body.claim);
      return receipt?NextResponse.json(receipt,{headers}):deny();
    }
    return deny();
  }catch{return deny();}
}
