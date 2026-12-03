import {NextResponse} from 'next/server';
import {withPermission} from '@/lib/rbac-server';
import {emptyPilotPost} from '@/workers/browser/pilot-request.mjs';
import {transportConfig,issueTransportFixture,makeConsumeClaim,validTransportReceipt,TRANSPORT_WORKER_URL} from '@/workers/browser/transport-fixture-policy.mjs';
import {reserveTransportFixture} from '@/lib/gojus/transport-fixture-admission';
import {trustedPdfHeaders} from '@/lib/gojus/worker-transport';
import {tenantHasFeature} from '@/lib/billing/tenant-features';
import {prisma} from '@/lib/prisma';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const deny=()=>json({ok:false},404);
// Explicit staging-only empty POST; does not open the login gate or read the vault.
export const POST=withPermission('INTEGRATIONS_EDIT',async(req,session)=>{
  const config=transportConfig(process.env,req.nextUrl.hostname);
  if(!config||req.nextUrl.protocol!=='https:'||req.nextUrl.search||req.headers.get('origin')!==req.nextUrl.origin||session.role!=='developer'||!session.userId||!await emptyPilotPost(req))return deny();
  const transport=trustedPdfHeaders({workerToken:config.token,oidcToken:req.headers.get('x-vercel-oidc-token'),vercelRuntime:true});
  if(!transport)return deny();
  try{
    const qa=await prisma.tenant.findUnique({where:{slug:'gojus-qa'},select:{id:true,status:true}});
    if(qa?.status!=='active'||qa.id!==session.tenantId||!await tenantHasFeature(qa.id,'gojus_robot'))return deny();
    const packet=issueTransportFixture(config);
    if(!await reserveTransportFixture(makeConsumeClaim(config,packet)))return json({ok:false},429);
    const response=await fetch(TRANSPORT_WORKER_URL,{method:'POST',headers:transport,body:JSON.stringify(packet),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15_000)});
    if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='application/json'||!response.body){await response.body?.cancel().catch(()=>undefined);return json({ok:false},502);}
    const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
    try{for(;;){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>1024)throw Error('limit');chunks.push(item.value);}}finally{await reader.cancel().catch(()=>undefined);}
    const receipt=JSON.parse(Buffer.concat(chunks,size).toString('utf8'));
    if(!validTransportReceipt(config,packet,receipt))return json({ok:false},502);
    await prisma.auditLog.create({data:{tenantId:qa.id,userId:session.userId,entityType:'gojus_transport_fixture',entityId:packet.runId,action:'gojus.transport_fixture.verified',metadata:{synthetic:true,externalLogin:false,vmStarted:false}}});
    return json({ok:true,synthetic:true,externalLogin:false,vmStarted:false});
  }catch{return json({ok:false},503);}
});
