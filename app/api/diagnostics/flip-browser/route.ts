import {NextRequest,NextResponse} from 'next/server';
import {stagingBrowserQaAllowed} from '@/lib/gojus/browser-qa-policy';
import {trustedPdfHeaders} from '@/lib/gojus/worker-transport';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=120;
const json=(data:object,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
let running=false;
let attempted=false;
export async function GET(req:NextRequest){
  if(!stagingBrowserQaAllowed(process.env,req.nextUrl.hostname)||req.nextUrl.searchParams.get('run')!=='1'||[...req.nextUrl.searchParams.keys()].length!==1)return json({error:'not_found'},404);
  const headers=trustedPdfHeaders({workerToken:process.env.FLIP_BROWSER_QA_TOKEN||'',oidcToken:req.headers.get('x-vercel-oidc-token'),vercelRuntime:process.env.VERCEL==='1'});
  if(!headers)return json({ok:false,step:'config'},503);
  if(running||attempted)return json({ok:false,step:'busy'},429);
  running=true;attempted=true;
  try{
    const response=await fetch('https://flip-browser-staging.vercel.app/api/qa',{method:'POST',headers,body:JSON.stringify({runId:process.env.FLIP_BROWSER_QA_RUN_ID}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(90000)});
    if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='application/json'||!response.body)return json({ok:false,step:'worker'},502);
    const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
    try{for(;;){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>2048)throw Error('limit');chunks.push(item.value);}}finally{await reader.cancel().catch(()=>undefined);}
    const d=JSON.parse(Buffer.concat(chunks,size).toString('utf8'));
    if(d.ok!==true||d.synthetic!==true||d.login!==true||d.landing!==true||d.externalRequestBlocked!==true||d.chromiumSandbox!==true||d.sessionClosed!==true||d.vmStopped!==true||!Number.isSafeInteger(d.elapsedMs)||d.elapsedMs<0||d.elapsedMs>30000)return json({ok:false,step:'result'},502);
    return json({ok:true,synthetic:true,browserTested:true,login:true,landing:true,externalRequestBlocked:true,chromiumSandbox:true,sessionClosed:true,vmStopped:true,elapsedMs:d.elapsedMs});
  }catch{return json({ok:false,step:'unavailable'},503);}
  finally{running=false;}
}
