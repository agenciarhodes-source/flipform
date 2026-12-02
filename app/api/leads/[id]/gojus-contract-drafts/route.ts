import {NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {withPermission,canEditLead} from '@/lib/rbac-server';
import {getLeadScopeForRole} from '@/lib/rbac';
import {getVerifiedSessionFromRequest} from '@/lib/auth';
import {tenantHasFeature} from '@/lib/billing/tenant-features';
import {rateLimit} from '@/lib/rate-limit';
import {contractDraftView,getDraftDownload,generateContractDrafts,draftEnabled,draftRequest,DraftError} from '@/lib/gojus/contract-draft-service';
import {extractionEnabled,sourceRequest,extractionRequest,listExtractionSources,extractContractFields} from '@/lib/gojus/contract-extraction-service';
import {signingView,signingRequest,signingEnabled,prepareSigning,refreshSigning,releaseSigning,sendSigningLink} from '@/lib/gojus/manual-signing-service';

import {finalBundleRequest,finalBundleEnabled,finalBundleView,generateFinalBundle,approveFinalBundle} from '@/lib/gojus/final-bundle-service';
import {GoJusBundleError} from '@/lib/gojus/bundle-service';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=120;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const json=(value:object,status=200)=>NextResponse.json(value,{status,headers});
const denied=()=>json({error:'Recurso indisponível.'},404);
type Session=NonNullable<Awaited<ReturnType<typeof getVerifiedSessionFromRequest>>>;
async function eligible(session:Session,leadId:string){
  if(!session.tenantId||!draftEnabled()||!await tenantHasFeature(session.tenantId,'gojus_sheet'))return false;
  const lead=await prisma.lead.findFirst({where:{...getLeadScopeForRole(session),id:leadId,tenantId:session.tenantId},select:{id:true,assignedTo:true}});
  return !!lead&&canEditLead(session.role,lead,session.userId);
}
export const GET=withPermission('LEADS_VIEW',async(req,session,ctx:{params:{id:string}})=>{
  try{
    const leadId=ctx.params.id;if(!await eligible(session,leadId))return denied();
    const scope={tenantId:session.tenantId,leadId,userId:session.userId};
    const params=req.nextUrl.searchParams;
    if(params.has('download')){
      const id=params.get('download')||'';
      if(!/^[a-f0-9-]{36}$/.test(id)||[...params.keys()].length!==1)return denied();
      const url=await getDraftDownload(scope,id);
      if(!url)return denied();
      return NextResponse.redirect(url,{status:303,headers});
    }
    if(params.has('bundle')){
      const batchId=params.get('bundle')||'';
      if(!/^[a-f0-9-]{36}$/.test(batchId)||[...params.keys()].length!==1)return denied();
      return json(await finalBundleView(scope,batchId));
    }
    if(req.nextUrl.search)return denied();
    return json({...await contractDraftView(scope),extractionEnabled:extractionEnabled()&&await tenantHasFeature(session.tenantId,'lead_cpf'),signing:await signingView(scope)});
  }catch{return json({error:'Não foi possível preparar os contratos.'},503);}
});
export const POST=withPermission('LEADS_VIEW',async(req,session,ctx:{params:{id:string}})=>{
  try{
    const leadId=ctx.params.id;if(!await eligible(session,leadId))return denied();
    if(req.nextUrl.search||req.headers.get('origin')!==req.nextUrl.origin||
       (req.headers.has('sec-fetch-site')&&req.headers.get('sec-fetch-site')!=='same-origin')||
       req.headers.get('content-type')?.split(';')[0]!=='application/json')return denied();
    const declared=req.headers.get('content-length');
    if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>32768))return json({error:'Requisição inválida.'},400);
    const reader=req.body?.getReader();
    if(!reader)return json({error:'Requisição inválida.'},400);
    const chunks:Uint8Array[]=[];let size=0;let raw:unknown=null;
    try{
      while(true){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>32768)return json({error:'Requisição inválida.'},400);chunks.push(item.value);}
      raw=JSON.parse(Buffer.concat(chunks,size).toString('utf8'));
    }catch{return json({error:'Requisição inválida.'},400);}finally{await reader.cancel().catch(()=>undefined);}
    const scope={tenantId:session.tenantId,leadId,userId:session.userId};
    const revalidate=async()=>{
      const current=await getVerifiedSessionFromRequest(req);
      return !!current&&current.userId===session.userId&&current.tenantId===session.tenantId&&await eligible(current,leadId);
    };
    const bundle=finalBundleRequest.safeParse(raw);
    if(bundle.success){
      if(!await finalBundleEnabled(scope))return denied();
      const rate=await rateLimit({key:'gojus-reviewed-bundle:'+session.tenantId,limit:3,windowMs:60_000});
      if(!rate.allowed)return json({error:'Muitas solicitações. Confira o andamento antes de continuar.'},429);
      const input=bundle.data;
      return json(input.action==='generate'?await generateFinalBundle(scope,input.batchId,req.headers.get('x-vercel-oidc-token'),revalidate):await approveFinalBundle(scope,input,revalidate));
    }
    const signing=signingRequest.safeParse(raw);
    if(signing.success){
      if(!await signingEnabled(scope))return denied();
      const rate=await rateLimit({key:'gojus-manual-signing:'+session.tenantId,limit:12,windowMs:60_000});
      if(!rate.allowed)return json({error:'Muitas solicitações. Confira o andamento antes de continuar.'},429);
      const input=signing.data;
      if(input.action==='prepare')return json(await prepareSigning(scope,input,revalidate));
      if(input.action==='refresh')return json(await refreshSigning(scope,input.draftId,revalidate));
      if(input.action==='release')return json(await releaseSigning(scope,input,revalidate));
      return json(await sendSigningLink(scope,input.draftId,revalidate));
    }
    const sources=sourceRequest.safeParse(raw);
    if(sources.success)return json(await listExtractionSources(scope,sources.data));
    const extract=extractionRequest.safeParse(raw);
    if(extract.success){
      if(!extractionEnabled())return denied();
      const rate=await rateLimit({key:'gojus-contract-extract:'+session.tenantId,limit:3,windowMs:60_000});
      if(!rate.allowed)return json({error:'Muitas leituras. Tente novamente depois.'},429);
      return json(await extractContractFields(scope,extract.data,revalidate));
    }
    const parsed=draftRequest.safeParse(raw);
    if(!parsed.success)return json({error:'Confira a seleção dos modelos e os campos.'},400);
    const limit=await rateLimit({key:'gojus-contract-draft:'+session.tenantId+':'+session.userId,limit:3,windowMs:60_000});
    if(!limit.allowed)return json({error:'Muitas solicitações. Tente novamente depois.'},429);
    return json(await generateContractDrafts(scope,parsed.data,revalidate));
  }catch(error){
    if(error instanceof GoJusBundleError){
      if(error.code==='too_large')return json({error:'Documentos acima do limite de geração.'},413);
      if(error.code==='changed'||error.code==='incomplete')return json({error:'Documentação pendente ou alterada. Revise o caso.'},409);
    }
    if(error instanceof DraftError&&['invalid','changed','not_ready'].includes(error.code))return json({error:'Campos, modelos ou caso pendentes ou alterados. Confira os documentos e recarregue.'},409);
    return json({error:'Não foi possível concluir a leitura ou geração. Confira os arquivos e tente novamente.'},503);
  }
});
