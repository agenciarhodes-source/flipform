'use client';
import {useState} from 'react';
import {Button,buttonVariants} from '@/components/ui/button';
import {toast} from 'sonner';
import {GoJusFinalBundle} from './gojus-final-bundle';
import {reviewedBatchApprovals} from '@/lib/gojus/manual-signing-rules';
type Draft={id:string;name:string;conversationId:string;batchId?:string;situation?:string;expiresAt:string;createdAt:string};
type Item={id:string;batchId:string;expectedIds:string[];name:string;conversationId:string;status:string;originalId:string|null;originalHash:string|null;signedId:string|null;sentAt:string|null};
export type SigningView={enabled:boolean;items:Item[];delivery?:string};
const labels:Record<string,string>={gojus_creating:'Criação em andamento ou indeterminada',gojus_prepared:'Aguardando PDF convertido',gojus_review:'Aguardando aprovação do PDF',gojus_released:'Link liberado',gojus_signed:'Assinatura recebida — confira o PDF',gojus_refused:'Assinatura recusada',gojus_uncertain:'Resultado incerto — reconciliação manual obrigatória'};
export function GoJusManualSigning({leadId,endpoint,drafts,view,onChange,busy,onBusy}:{leadId:string;endpoint:string;drafts:Draft[];view:SigningView;onChange:(view:SigningView)=>void;busy:boolean;onBusy:(v:boolean)=>void}){
  const [checked,setChecked]=useState<Record<string,string>>({});
  const [error,setError]=useState('');
  const batches=[...new Set([...drafts.filter(d=>d.situation==='adult'&&d.batchId).map(d=>d.batchId!),...view.items.map(i=>i.batchId)])];
  const files=(id:string)=>'/api/leads/'+encodeURIComponent(leadId)+'/attachments/'+encodeURIComponent(id);
  async function act(input:Record<string,unknown>){
    if(busy)return;onBusy(true);setError('');
    try{
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),cache:'no-store'});
      const data=await r.json();if(!r.ok||!Array.isArray(data.items))throw Error(data.error||'Operação não concluída.');
      onChange(data);
      if(data.delivery)toast[data.delivery==='sent'?'success':'warning'](data.delivery==='sent'?'Link enviado pelo WhatsApp.':'Entrega não confirmada. Confira a conversa; não repita o envio.');
      else toast.success('Situação atualizada. Confira os documentos.');
    }catch(e){setError(e instanceof Error?e.message:'Operação indisponível.');}finally{onBusy(false);}
  }
  if(!view.enabled)return null;
  return <section className="rounded border p-3 space-y-3">
    <h4 className="font-medium">Revisão e assinatura dos contratos</h4>
    <p className="text-xs text-muted-foreground">Piloto manual para titular adulto. A ZapSign converte o Word em PDF. A equipe deve revisar todo o PDF antes de liberar os links. Casos com representante ou assinatura a rogo ainda exigem procedimento manual.</p>
    {!batches.length&&<p className="text-sm text-muted-foreground">Gere um novo conjunto de contratos para iniciar. Rascunhos anteriores a esta versão não estão vinculados a um lote.</p>}
    {batches.map(batchId=>{
      const docs=drafts.filter(d=>d.batchId===batchId);
      const items=view.items.filter(i=>i.batchId===batchId);
      const expectedIds=items[0]?.expectedIds??docs.map(d=>d.id);
      const ids=[...new Set([...expectedIds,...docs.map(d=>d.id),...items.map(i=>i.id)])];
      const approvals=reviewedBatchApprovals(expectedIds,items,checked);
      const complete=expectedIds.length>0&&expectedIds.length===items.length&&expectedIds.every(id=>items.some(i=>i.id===id&&i.status==='gojus_signed'&&!!i.signedId));
      return <div key={batchId} className="rounded border p-3 space-y-3">
        <p className="text-sm font-medium">Conjunto {batchId.slice(0,8)} · {docs.length?new Date(docs[0]!.createdAt).toLocaleString('pt-BR'):'PDFs e registros preservados após expiração do Word'}</p>
        {ids.map(id=>{
          const d=docs.find(d=>d.id===id),i=items.find(i=>i.id===id);
          return <div key={id} className="border-b pb-3 space-y-2">
            <p className="text-sm">{d?.name||i?.name}</p><p className="text-xs text-muted-foreground">{i?labels[i.status]||'Revisão necessária' :d?'Ainda não preparado':'Word expirado — reconciliação manual necessária'}</p>
            <div className="flex flex-wrap gap-2">
              {!i&&d&&<Button type="button" size="sm" disabled={busy} onClick={()=>{if(window.confirm('Conferiu o Word preenchido, o titular e a tese? A criação na ZapSign poderá consumir créditos e não pode ser repetida automaticamente.'))void act({action:'prepare',batchId,draftId:id,confirmed:true});}}>Preparar PDF para assinatura</Button>}
              {i&&['gojus_prepared','gojus_review','gojus_released'].includes(i.status)&&<Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void act({action:'refresh',draftId:id})}>Consultar situação</Button>}
              {i?.originalId&&<a className={buttonVariants({size:'sm',variant:'outline'})} href={files(i.originalId)} target="_blank" rel="noreferrer">Abrir PDF para revisão</a>}
              {i?.signedId&&<a className={buttonVariants({size:'sm',variant:'outline'})} href={files(i.signedId)} target="_blank" rel="noreferrer">Baixar PDF assinado</a>}
              {i?.status==='gojus_released'&&!i.sentAt&&<Button type="button" size="sm" disabled={busy} onClick={()=>{if(window.confirm('Enviar o link de assinatura deste documento ao cliente desta conversa pelo WhatsApp?'))void act({action:'send',draftId:id,confirmed:true});}}>Enviar para assinatura</Button>}
              {i?.status==='gojus_released'&&i.sentAt&&<span className="text-xs text-muted-foreground">Envio confirmado pelo sistema</span>}
            </div>
            {i?.status==='gojus_review'&&i.originalHash&&i.originalId&&<label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={busy} checked={checked[id]===i.originalHash} onChange={e=>setChecked(old=>({...old,[id]:e.target.checked?i.originalHash!:''}))}/>Conferi todas as páginas deste PDF e os campos e signatário estão corretos.</label>}
          </div>;
        })}
        <Button type="button" size="sm" disabled={busy||!approvals} onClick={()=>{if(approvals&&window.confirm('Aprovar todos os PDFs deste conjunto e liberar os links? Nenhuma mensagem será enviada nesta ação.'))void act({action:'release',batchId,approvals,confirmed:true});}}>Aprovar PDFs e liberar assinatura</Button>
        {items.length>0&&<GoJusFinalBundle key={batchId} leadId={leadId} endpoint={endpoint} batchId={batchId} complete={complete} busy={busy} onBusy={onBusy}/>}
      </div>;
    })}
    {error&&<p role="alert" className="text-sm text-red-600">{error} Recarregue para verificar o estado. Não recrie solicitações incertas.</p>}
    <p className="text-xs text-muted-foreground">O retorno assinado é guardado separadamente. A assinatura recebida não comprova por si só a adequação jurídica. O lançamento no GoJus permanece bloqueado neste piloto.</p>
  </section>;
}
