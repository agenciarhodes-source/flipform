import {NextRequest,NextResponse} from 'next/server';
import {stagingBrowserQaAllowed} from '@/lib/gojus/browser-qa-policy';
import {trustedPdfHeaders} from '@/lib/gojus/worker-transport';
import {parseQaTicketDetailed} from '@/workers/browser/qa-policy.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=120;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'};
const json=(data:object,status=200)=>NextResponse.json(data,{status,headers});
const form='<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Flip Browser QA</title></head><body><h1>Flip Browser — QA sintético</h1><p>Staging apenas. Nenhum dado de cliente. Cole uma autorização assinada de uso único, válida por até dez minutos. Não cole chaves ou senhas.</p><form method="post" action="/api/diagnostics/flip-browser" autocomplete="off"><label for="ticket">Autorização temporária</label><input id="ticket" name="ticket" type="password" maxlength="160" required autocomplete="off"><button type="submit">Executar diagnóstico uma vez</button></form></body></html>';

export async function GET(req:NextRequest){
  if(!stagingBrowserQaAllowed(process.env,req.nextUrl.hostname)||req.nextUrl.search)return json({error:'not_found'},404);
  // GET only displays a fixed form; crawlers and link previews cannot start a VM.
  // A same-origin HTML form must preserve Origin on POST. no-referrer makes Chromium send null.
  // Only this static document uses same-origin; JSON stays no-referrer, no ticket ever enters the URL.
  return new NextResponse(form,{headers:{...headers,'Referrer-Policy':'same-origin','Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"}});
}

async function readTicket(req:NextRequest):Promise<string|null>{
  if(req.headers.get('content-type')!=='application/x-www-form-urlencoded'||!req.body)return null;
  const declared=req.headers.get('content-length');
  if(declared!==null&&(!/^[0-9]{1,3}$/.test(declared)||Number(declared)>256))return null;
  const reader=req.body.getReader();const chunks:Uint8Array[]=[];let size=0;
  try{
    for(;;){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>256)return null;chunks.push(item.value);}
    const params=new URLSearchParams(Buffer.concat(chunks,size).toString('utf8'));
    return [...params.keys()].join(',')==='ticket'?params.get('ticket'):null;
  }catch{return null;}finally{await reader.cancel().catch(()=>undefined);}
}

export async function POST(req:NextRequest){
  if(!stagingBrowserQaAllowed(process.env,req.nextUrl.hostname))return json({error:'not_found'},404);
  // Only protected staging may log fixed classifications, never request data or secrets.
  if(req.nextUrl.search){console.info('flip_browser_qa_rejected:query');return json({error:'not_found'},404);}
  if(req.headers.get('origin')!=='https://'+req.nextUrl.hostname){console.info('flip_browser_qa_rejected:origin');return json({error:'not_found'},404);}
  const ticket=await readTicket(req);
  const {claim,reason}=parseQaTicketDetailed(ticket,process.env.FLIP_BROWSER_QA_OPERATOR_KEY,req.nextUrl.hostname);
  if(!claim){
    console.info('flip_browser_qa_rejected',reason);
    return json({error:'not_found'},404);
  }
  console.info('flip_browser_qa_ticket_accepted');
  const transport=trustedPdfHeaders({workerToken:process.env.FLIP_BROWSER_QA_TOKEN||'',oidcToken:req.headers.get('x-vercel-oidc-token'),vercelRuntime:process.env.VERCEL==='1'});
  if(!transport)return json({ok:false,step:'config'},503);
  // No in-memory replay fallback. The worker claims the run by atomic named Sandbox.create.
  try{
    const response=await fetch('https://flip-browser-staging.vercel.app/api/qa',{method:'POST',headers:transport,body:JSON.stringify(claim),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(90000)});
    if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='application/json'||!response.body){await response.body?.cancel().catch(()=>undefined);return json({ok:false,step:'worker'},502);}
    const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
    try{for(;;){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>2048)throw Error('limit');chunks.push(item.value);}}finally{await reader.cancel().catch(()=>undefined);}
    const d=JSON.parse(Buffer.concat(chunks,size).toString('utf8'));
    if(d.ok!==true||d.synthetic!==true||d.login!==true||d.landing!==true||d.externalRequestBlocked!==true||d.chromiumSandbox!==true||d.sessionClosed!==true||d.vmStopped!==true||!Number.isSafeInteger(d.elapsedMs)||d.elapsedMs<0||d.elapsedMs>30000)return json({ok:false,step:'result'},502);
    return json({ok:true,synthetic:true,browserTested:true,login:true,landing:true,externalRequestBlocked:true,chromiumSandbox:true,sessionClosed:true,vmStopped:true,elapsedMs:d.elapsedMs});
  }catch{return json({ok:false,step:'unavailable'},503);}
}
