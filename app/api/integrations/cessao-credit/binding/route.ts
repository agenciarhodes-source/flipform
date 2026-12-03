import {NextResponse} from 'next/server';
import {withPermission} from '@/lib/rbac-server';
import {readBindingDraft,saveBindingDraft} from '@/lib/cessao-credit/binding-draft';
import {bindingDraftAllowed} from '@/lib/cessao-credit/binding-policy';

const headers={'Cache-Control':'no-store'};
const unavailable=()=>NextResponse.json({error:'Vinculação indisponível ou seleção inválida.'},{status:403,headers});
export const GET=withPermission('INTEGRATIONS_VIEW',async(_req,session)=>{
  const result=await readBindingDraft(session);
  return result?NextResponse.json(result,{headers}):unavailable();
});
export const POST=withPermission('INTEGRATIONS_MANAGE',async(req,session)=>{
  if(req.headers.get('origin')!==req.nextUrl.origin||!bindingDraftAllowed(process.env,session.tenantId)||
    req.headers.get('content-type')?.split(';')[0]!=='application/json')return unavailable();
  try{
    const reader=req.body?.getReader();if(!reader)return unavailable();
    const chunks:Uint8Array[]=[];let size=0;
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){await reader.cancel();return unavailable();}chunks.push(value);}
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
    const result=await saveBindingDraft(session,data);
    return result?NextResponse.json(result,{headers}):unavailable();
  }catch{return unavailable();}
});
