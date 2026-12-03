import {NextResponse} from 'next/server';
import {withPermission} from '@/lib/rbac-server';
import {testCessaoConnection} from '@/lib/cessao-credit/probe-service';
import {probeAllowed} from '@/lib/cessao-credit/probe-policy';

export const runtime='nodejs';
export const POST=withPermission('INTEGRATIONS_MANAGE',async(req,session)=>{
  const headers={'Cache-Control':'no-store'};
  if(req.headers.get('origin')!==req.nextUrl.origin||req.body!==null||
     !probeAllowed(process.env,session.tenantId))return NextResponse.json({error:'Teste indisponível.'},{status:403,headers});
  try{return NextResponse.json({result:await testCessaoConnection(session)},{headers});}
  catch{return NextResponse.json({error:'Teste indisponível.'},{status:503,headers});}
});
