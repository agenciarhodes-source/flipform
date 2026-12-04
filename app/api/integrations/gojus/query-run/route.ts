import {NextResponse} from 'next/server';
import {withPermission} from '@/lib/rbac-server';
import {prepareVerifiedQueryPilot} from '@/lib/gojus/query-pilot-orchestrator';
import {dispatchQueryRun,queryRuntimePerimeter} from '@/workers/browser/query-pilot-http.mjs';
import {queryAdmissionRunKey} from '@/lib/gojus/query-login-admission';
import {lifecycleGuardInstalled} from '@/lib/gojus/personal-account-vault';
import {prisma} from '@/lib/prisma';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=90;
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
export const POST = withPermission('INTEGRATIONS_EDIT',async(req,session)=>{
  try{
    if(!queryRuntimePerimeter(process.env,'issuer',req.nextUrl.hostname)||!await lifecycleGuardInstalled(prisma))return json({ok:false},404);
    const prepared=await prepareVerifiedQueryPilot(req);
    if(!prepared||prepared.scope.tenantId!==session.tenantId||prepared.scope.actorId!==session.userId)return json({ok:false},404);
    const outcome=await dispatchQueryRun({env:process.env,prepared,runtimeToken:req.headers.get('x-vercel-oidc-token')});
    const consumed=await prisma.rateLimitBucket.findUnique({where:{keyHash:queryAdmissionRunKey(prepared.scope)},select:{count:true}});
    const result=outcome&&consumed?.count===1?outcome.result:'unavailable';
    const vmStopped=outcome?.vmStopped===true;
    await prisma.auditLog.create({data:{tenantId:session.tenantId,userId:session.userId,entityType:'gojus_query_run',entityId:prepared.scope.runId,action:'gojus.query_run.completed',metadata:{result,vmStopped}}});
    return json({ok:result==='login_ok'&&vmStopped,result,vmStopped},result==='login_ok'&&vmStopped?200:502);
  }catch{return json({ok:false},503);}
});
