import {NextResponse} from 'next/server';
import {withPermission} from '@/lib/rbac-server';
import {readProbeJson} from '@/workers/browser/query-oidc-probe.mjs';
import {changeQueryPilotGate} from '@/lib/gojus/query-login-admission';
import {queryPilotIssuerUiHost,queryPilotIssuerUiAllowed,dispatchQueryStop} from '@/workers/browser/query-pilot-http.mjs';
import {lifecycleGuardInstalled} from '@/lib/gojus/personal-account-vault';
import {prisma} from '@/lib/prisma';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
export const POST = withPermission('INTEGRATIONS_EDIT',async(req,session)=>{
  try{
    if(req.nextUrl.protocol!=='https:'||req.nextUrl.search||req.headers.get('origin')!==req.nextUrl.origin||
       !queryPilotIssuerUiHost(process.env,req.nextUrl.hostname)||session.role!=='developer'||typeof session.sv!=='number'||typeof session.mfaVerifiedAt!=='number')return json({ok:false},404);
    const body=await readProbeJson(req,128);
    if(!body||Object.keys(body).sort().join(',')!=='action'||!['arm','stop'].includes(body.action))return json({ok:false},404);
    const actor={tenantId:session.tenantId,actorId:session.userId},proof={sessionVersion:session.sv,mfaVerifiedAt:session.mfaVerifiedAt};
    if(body.action==='arm'){
      if(!queryPilotIssuerUiAllowed(process.env,req.nextUrl.hostname)||!await lifecycleGuardInstalled(prisma))return json({ok:false},404);
      const ok=await changeQueryPilotGate(actor,proof,'arm');return json({ok},ok?200:404);
    }
    // Always try to close the database gate before contacting the worker, even if real flags are OFF.
    const gateClosed=await changeQueryPilotGate(actor,proof,'stop');
    if(!gateClosed)return json({ok:false,gateClosed:false,verificationRequired:true},503);
    const result=await dispatchQueryStop({env:process.env,runtimeToken:req.headers.get('x-vercel-oidc-token')});
    return json({ok:result?.ok===true,gateClosed,stopPassesOk:result?.ok===true,stopped:result?.stopped??0,verificationRequired:true},result?.ok===true?200:502);
  }catch{return json({ok:false,verificationRequired:true},503);}
});
