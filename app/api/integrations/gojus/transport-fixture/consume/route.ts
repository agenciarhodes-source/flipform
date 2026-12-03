import {NextResponse} from 'next/server';
import {transportConfig,transportBearer,validConsumeClaim} from '@/workers/browser/transport-fixture-policy.mjs';
import {consumeTransportFixture} from '@/lib/gojus/transport-fixture-admission';
import {prisma} from '@/lib/prisma';
import {tenantHasFeature} from '@/lib/billing/tenant-features';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=10;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const deny=()=>NextResponse.json({ok:false},{status:404,headers});
// Machine-only callback. Platform Trusted Sources + separate HMAC domain and bearer.
export async function POST(req:Request){
  try{
    const url=new URL(req.url);
    const config=transportConfig(process.env,url.hostname);
    if(!config||url.protocol!=='https:'||url.search||req.headers.get('content-type')!=='application/json'||!transportBearer(config,req.headers.get('authorization')))return deny();
    const length=Number(req.headers.get('content-length')||0);
    if(!Number.isFinite(length)||length>2048)return deny();
    const raw=await req.text();if(raw.length>2048)return deny();
    const claim=JSON.parse(raw);
    if(!validConsumeClaim(config,claim))return deny();
    const qa=await prisma.tenant.findUnique({where:{slug:'gojus-qa'},select:{id:true,status:true}});
    if(qa?.status!=='active'||!await tenantHasFeature(qa.id,'gojus_robot'))return deny();
    if(!await consumeTransportFixture(claim))return deny();
    return new NextResponse(null,{status:204,headers});
  }catch{return deny();}
}
