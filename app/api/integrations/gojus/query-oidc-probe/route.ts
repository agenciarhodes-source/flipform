import {NextResponse} from 'next/server';
import {withPermission} from '@/lib/rbac-server';
import {emptyPilotPost} from '@/workers/browser/pilot-request.mjs';
import {queryProbeConfig,newQueryProbe,queryProbeOutbound} from '@/workers/browser/query-oidc-probe.mjs';
import {queryOidcHeaders} from '@/workers/browser/query-peer-oidc.mjs';
import {reserveQueryProbe,queryProbeConsumed} from '@/lib/gojus/query-oidc-probe-admission';
import {queryOidcProbeAllowed} from '@/lib/gojus/query-oidc-probe-gate';
import {prisma} from '@/lib/prisma';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const deny=()=>json({ok:false},404);
export const POST = withPermission('INTEGRATIONS_EDIT',async(req,session)=>{
  try{
    const config=queryProbeConfig(process.env,'issuer',req.nextUrl.hostname);
    const now=Math.floor(Date.now()/1000);
    if(!config||req.nextUrl.protocol!=='https:'||req.nextUrl.search||req.headers.get('origin')!==req.nextUrl.origin||
      session.role!=='developer'||session.tenantId!==config.tenantId||!session.userId||typeof session.mfaVerifiedAt!=='number'||
      !Number.isSafeInteger(session.mfaVerifiedAt)||session.mfaVerifiedAt>now||now-session.mfaVerifiedAt>=300||
      !await emptyPilotPost(req))return deny();
    const runtimeToken=req.headers.get('x-vercel-oidc-token');
    if(!queryOidcHeaders(runtimeToken)||!await queryOidcProbeAllowed(config.tenantId))return deny();
    const packet=newQueryProbe(config);
    if(!await reserveQueryProbe(config.tenantId,packet))return json({ok:false},429);
    if(!await queryProbeOutbound({config,packet,runtimeToken})||!await queryProbeConsumed(config.tenantId,packet))return json({ok:false},502);
    await prisma.auditLog.create({data:{tenantId:config.tenantId,userId:session.userId,entityType:'gojus_oidc_probe',entityId:packet.runId,action:'gojus.oidc_probe.verified',metadata:{synthetic:true,externalLogin:false,vmStarted:false}}});
    return json({ok:true,synthetic:true,oidcRoundTrip:true,externalLogin:false,vmStarted:false});
  }catch{return deny();}
});
