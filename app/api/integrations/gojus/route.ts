import {NextResponse} from 'next/server';
import {withPermission} from '@/lib/rbac-server';
import {rateLimit} from '@/lib/rate-limit';
import {queryPilotIssuerUiAllowed} from '@/workers/browser/query-pilot-http.mjs';
import {queryProbeUiConfig} from '@/workers/browser/query-oidc-probe.mjs';
import {queryOidcProbeAllowed} from '@/lib/gojus/query-oidc-probe-gate';
import {personalAccountsView,mutatePersonalAccount,personalAccountsAuthorized} from '@/lib/gojus/personal-account-vault';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
const json=(data:object,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export const GET=withPermission('INTEGRATIONS_VIEW',async(req,session)=>{
  if(session.role!=='developer'||!await personalAccountsAuthorized(session))return json({error:'Recurso não disponível.'},403);
  try{
    const view=await personalAccountsView(session);
    const probe=queryProbeUiConfig(process.env,req.nextUrl.hostname);
    const probeAvailable=!!probe&&probe.tenantId===session.tenantId&&await queryOidcProbeAllowed(probe.tenantId).catch(()=>false);
    const pilotAvailable=queryPilotIssuerUiAllowed(process.env,req.nextUrl.hostname);
    return json({...view,probeAvailable,pilotAvailable});
  }catch{return json({error:'Configuração indisponível.'},503);}
});
export const POST=withPermission('INTEGRATIONS_EDIT',async(req,session)=>{
  if(session.role!=='developer'||!await personalAccountsAuthorized(session))return json({error:'Recurso não disponível.'},403);
  if(req.headers.get('origin')!==req.nextUrl.origin||req.headers.get('content-type')?.split(';')[0]!=='application/json')return json({error:'Requisição inválida.'},403);
  const length=Number(req.headers.get('content-length')||0);
  if(length>8192)return json({error:'Requisição inválida.'},400);
  const raw=await req.text().catch(()=>null);
  if(!raw||raw.length>8192)return json({error:'Requisição inválida.'},400);
  let body;try{body=JSON.parse(raw);}catch{return json({error:'Requisição inválida.'},400);}
  if(!['save','remove'].includes(body?.action))return json({error:'Requisição inválida.'},400);
  const limit=await rateLimit({key:'gojus-login:'+session.tenantId,limit:3,windowMs:60_000});
  if(!limit.allowed)return json({error:'Muitas tentativas. Tente novamente depois.'},429);
  try{
    return json(await mutatePersonalAccount(session,body));
  }catch{return json({error:'Operação indisponível ou dados inválidos. Confira a configuração.'},503);}
});
