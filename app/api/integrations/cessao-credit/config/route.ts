import { NextResponse } from 'next/server';
import { withPermission } from '@/lib/rbac-server';
import { getWorkspace360Access } from '@/lib/workspace-360/access';
import { readCessaoConfig, mutateCessaoConfig, cessaoConfigVisible } from '@/lib/cessao-credit/config-vault';
import { stagingConfigAllowed } from '@/lib/cessao-credit/config-policy';

const unavailable=()=>NextResponse.json({error:'Configuração indisponível.'},{status:403,headers:{'Cache-Control':'no-store'}});
const reply=(data:unknown)=>NextResponse.json(data,{headers:{'Cache-Control':'no-store'}});
export const GET=withPermission('INTEGRATIONS_VIEW',async(_req,session)=>{
  try { if(!(await getWorkspace360Access(session)).universal)return unavailable(); return reply(await readCessaoConfig(session)); } catch { return unavailable(); }
});
export const POST=withPermission('INTEGRATIONS_MANAGE',async(req,session)=>{
  if(req.headers.get('origin')!==req.nextUrl.origin || !stagingConfigAllowed(process.env,session.tenantId) ||
     !await cessaoConfigVisible(session) || !(await getWorkspace360Access(session)).universal || req.headers.get('content-type')?.split(';')[0]!=='application/json')return unavailable();
  try {
    const reader=req.body?.getReader();
    if(!reader)return unavailable();
    const chunks:Uint8Array[]=[];let size=0;
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){await reader.cancel();return unavailable();}chunks.push(value);}
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
    return reply(await mutateCessaoConfig(session,JSON.parse(raw)));
  }catch{return unavailable();}
});
