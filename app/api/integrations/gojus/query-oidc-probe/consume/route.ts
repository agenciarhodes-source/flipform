import {NextResponse} from 'next/server';
import {queryProbeConfig,readProbeJson,validQueryProbe} from '@/workers/browser/query-oidc-probe.mjs';
import {verifyQueryProbeOidc} from '@/workers/browser/query-peer-oidc.mjs';
import {consumeQueryProbe} from '@/lib/gojus/query-oidc-probe-admission';
import {queryOidcProbeAllowed} from '@/lib/gojus/query-oidc-probe-gate';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=10;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const deny=()=>NextResponse.json({ok:false},{status:404,headers});
export async function POST(req:Request){
  try{
    const url=new URL(req.url),config=queryProbeConfig(process.env,'issuer',url.hostname);
    if(!config||url.protocol!=='https:'||url.search||req.headers.get('content-type')!=='application/json')return deny();
    if(!await verifyQueryProbeOidc({env:process.env,peer:'worker',token:req.headers.get('x-flip-gojus-oidc')}))return deny();
    const packet=await readProbeJson(req);
    if(!validQueryProbe(config,packet)||!await queryOidcProbeAllowed(config.tenantId))return deny();
    if(!await consumeQueryProbe(config.tenantId,packet))return deny();
    return new NextResponse(null,{status:204,headers});
  }catch{return deny();}
}
