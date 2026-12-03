import {NextResponse} from 'next/server';
import {withPermission} from '@/lib/rbac-server';
import {emptyPilotPost} from '@/workers/browser/pilot-request.mjs';
import {personalAccountsAuthorized,verifyQueryCredential} from '@/lib/gojus/personal-account-vault';
import {rateLimit} from '@/lib/rate-limit';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=15;
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const denied=()=>json({ok:false,externalLogin:false},403);

// Same-origin explicit developer operation; accepts no body, credential or tenant identifier.
// It is independent from the external login admission gate and cannot arm it.
export const POST=withPermission('INTEGRATIONS_EDIT',async(req,session)=>{
  if(session.role!=='developer'||!session.userId||req.nextUrl.protocol!=='https:'||req.nextUrl.search||
    req.headers.get('origin')!==req.nextUrl.origin||!await emptyPilotPost(req))return denied();
  try{
    if(!await personalAccountsAuthorized(session))return denied();
    const limit=await rateLimit({key:'gojus-query-vault-verify:'+session.tenantId,limit:3,windowMs:60_000});
    if(!limit.allowed)return json({ok:false,externalLogin:false},429);
    const ok=await verifyQueryCredential(session);
    return json({ok,externalLogin:false},ok?200:503);
  }catch{return json({ok:false,externalLogin:false},503);}
});
