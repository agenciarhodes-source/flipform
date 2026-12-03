'use client';
import {useEffect,useState} from 'react';
import {Button,buttonVariants} from '@/components/ui/button';
type Bundle={attachmentId:string;hash:string;pages:number;count:number;size:number;createdAt:string;approvalRecorded:boolean};
type View={enabled:boolean;item:Bundle|null};
export function GoJusFinalBundle({leadId,endpoint,batchId,complete,busy,onBusy}:{leadId:string;endpoint:string;batchId:string;complete:boolean;busy:boolean;onBusy:(v:boolean)=>void}){
  const [view,setView]=useState<View|null>(null);
  const [checked,setChecked]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    fetch(endpoint+'?bundle='+encodeURIComponent(batchId),{cache:'no-store'}).then(async r=>r.ok?await r.json():null).then(v=>{if(active)setView(v);}).catch(()=>{if(active)setError('Não foi possível consultar o PDF completo.');});
    return()=>{active=false;};
  },[endpoint,batchId]);
  async function act(action:'generate'|'approve'){
    if(busy||!complete||(action==='approve'&&(!checked||!view?.item)))return;
    const item=view?.item;
    onBusy(true);setError('');setChecked(false);
    try{
      const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,batchId,confirmed:true,...(action==='approve'&&item?{attachmentId:item.attachmentId,hash:item.hash}:{})}),cache:'no-store'});
      const data=await res.json();
      if(!res.ok||data.enabled!==true)throw Error(data.error||'Não foi possível concluir.');
      setView(data);
    }catch(e){setError(e instanceof Error?e.message:'Operação indisponível.');}finally{onBusy(false);}
  }
  if(!view?.enabled)return error?<p role="alert" className="text-sm text-red-600">{error}</p>:null;
  const item=view.item;
  return <section className="rounded border p-3 space-y-2">
    <h5 className="font-medium text-sm">Documentação completa para o GoJus</h5>
    <p className="text-xs text-muted-foreground">Reúne os documentos exigidos pela tese e todos os PDFs assinados deste conjunto. A cópia unificada não substitui os originais nem conserva suas assinaturas criptográficas.</p>
    <Button type="button" size="sm" disabled={busy||!complete} onClick={()=>{if(window.confirm('Conferiu os documentos de origem e todos os PDFs assinados deste conjunto? Gerar uma nova cópia para revisão?'))void act('generate');}}>Gerar PDF completo</Button>
    {!complete&&<p className="text-xs text-muted-foreground">Aguarde todos os documentos assinados.</p>}
    {item&&<div className="space-y-2">
      <p className="text-sm">{item.count} arquivos · {item.pages} páginas · {(item.size/1048576).toFixed(2)} MB</p>
      <p className="text-xs text-muted-foreground">Versão de {new Date(item.createdAt).toLocaleString('pt-BR')} · {item.approvalRecorded?'Aprovação registrada; será revalidada antes de eventual lançamento.':'Pendente de conferência final.'}</p>
      <a className={buttonVariants({size:'sm',variant:'outline'})} href={'/api/leads/'+encodeURIComponent(leadId)+'/attachments/'+encodeURIComponent(item.attachmentId)} target="_blank" rel="noreferrer">Abrir / baixar PDF completo</a>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={busy||!complete} checked={checked} onChange={e=>setChecked(e.target.checked)}/>Conferi todas as páginas, a documentação, as assinaturas e o vínculo com o titular e a tese.</label>
      <Button type="button" size="sm" disabled={busy||!complete||!checked} onClick={()=>void act('approve')}>Aprovar PDF completo</Button>
    </div>}
    {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
    <p className="text-xs text-muted-foreground">Nenhum registro é enviado ao GoJus nesta etapa.</p>
  </section>;
}
