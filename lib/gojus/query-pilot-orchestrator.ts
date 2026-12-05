import 'server-only';
import type {NextRequest} from 'next/server';
import {getVerifiedSessionFromRequest} from '@/lib/auth';
import {can} from '@/lib/rbac';
import {queryPilotIssuerUiHost} from '@/workers/browser/query-pilot-http.mjs';
import {emptyPilotPost} from '@/workers/browser/pilot-request.mjs';
import {prepareQueryPilotRun} from './query-login-admission';

// Internal only: caller must invoke from a separately reviewed protected route.
// Do not serialize proof or scope to the browser. No endpoint or network request here.
export async function prepareVerifiedQueryPilot(req:NextRequest){
  try{
    if(process.env.GOJUS_QUERY_ORCHESTRATION_ENABLED!=='1'||
      req.method!=='POST'||req.nextUrl.protocol!=='https:'||req.nextUrl.search||
      !queryPilotIssuerUiHost(process.env,req.nextUrl.hostname)||req.headers.get('origin')!==req.nextUrl.origin||
      !await emptyPilotPost(req))return null;
    const session=await getVerifiedSessionFromRequest(req);
    if(!session||session.role!=='developer'||!can(session.role,'INTEGRATIONS_EDIT')||
      typeof session.sv!=='number'||typeof session.mfaVerifiedAt!=='number')return null;
    return prepareQueryPilotRun({tenantId:session.tenantId,actorId:session.userId},{sessionVersion:session.sv,mfaVerifiedAt:session.mfaVerifiedAt});
  }catch{return null;}
}
