'use client';
import {useState} from 'react';
import {CESSAO_STAGES,CESSAO_PIPELINE_NAME} from '@/lib/cessao-credit/binding-policy';
type Choice={id:string;name:string;eligible:boolean};
type State={pipelineConflict:boolean;members:Choice[];numbers:Choice[];draft:{membershipId:string;whatsappConnectionId:string;revision:number}|null};
export function CessaoBindingCard({enabled}:{enabled:boolean}){
  const [state,setState]=useState<State|null>(null);
  const [member,setMember]=useState('');
  const [number,setNumber]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  async function request(action:'read'|'save'|'clear'){
    if(!enabled||busy)return;
    if(action==='clear'&&!window.confirm('Remover apenas o rascunho de vinculação?'))return;
    setBusy(true);setMessage('');
    try{
      const response=await fetch('/api/integrations/cessao-credit/binding',action==='read'?{cache:'no-store'}:{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(action==='clear'?{action,expectedRevision:state?.draft?.revision??0}:{action,expectedRevision:state?.draft?.revision??0,membershipId:member,whatsappConnectionId:number})});
      if(!response.ok)throw Error();
      const next=await response.json() as State;setState(next);
      setMember(next.draft?.membershipId||'');setNumber(next.draft?.whatsappConnectionId||'');
      if(action!=='read')setMessage(action==='save'?'Rascunho salvo. Nenhum vínculo ou permissão foi ativado.':'Rascunho removido.');
    }catch{setMessage('Não foi possível concluir. Verifique a homologação, a credencial e as seleções.');setState(null);}
    finally{setBusy(false);}
  }
  return <div className="border-t pt-4 space-y-3 text-sm">
    <h3 className="font-medium">Vinculação operacional — rascunho</h3>
    <p>Pipeline proposto: {CESSAO_PIPELINE_NAME} (novo, ainda não criado)</p>
    <ol className="list-decimal pl-5 text-muted-foreground">{CESSAO_STAGES.map(stage=><li key={stage.name}>{stage.name}</li>)}</ol>
    <p>Não altera acessos, não cria pipeline e não importa clientes.</p>
    {!enabled?<p>Configuração disponível somente em homologação autorizada.</p>:<>
      <button type="button" className="rounded-md border px-3 py-2" disabled={busy} onClick={()=>void request('read')}>Carregar opções</button>
      {state&&<div className="space-y-3">
        {state.pipelineConflict&&<p role="alert">Já existe um pipeline com esse nome. Revisão técnica necessária.</p>}
        <label className="block" htmlFor="cessao-binding-member">Atendente exclusiva</label>
        <select id="cessao-binding-member" className="w-full rounded-md border bg-background p-2" value={member} disabled={busy} onChange={e=>setMember(e.target.value)}><option value="">Selecione</option>{state.members.map(m=><option key={m.id} value={m.id} disabled={!m.eligible}>{m.name}{m.eligible?'':' — já vinculada a atendimento'}</option>)}</select>
        <label className="block" htmlFor="cessao-binding-number">WhatsApp exclusivo</label>
        <select id="cessao-binding-number" className="w-full rounded-md border bg-background p-2" value={number} disabled={busy} onChange={e=>setNumber(e.target.value)}><option value="">Selecione</option>{state.numbers.map(n=><option key={n.id} value={n.id} disabled={!n.eligible}>{n.name}{n.eligible?'':' — não disponível para novo funil'}</option>)}</select>
        <div className="flex flex-wrap gap-2"><button type="button" className="rounded-md bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50" disabled={busy||state.pipelineConflict||!state.members.some(m=>m.id===member&&m.eligible)||!state.numbers.some(n=>n.id===number&&n.eligible)} onClick={()=>void request('save')}>Salvar rascunho</button>{state.draft&&<button type="button" className="rounded-md border px-3 py-2" disabled={busy} onClick={()=>void request('clear')}>Remover rascunho</button>}</div>
      </div>}
    </>}
    {message&&<p role="status">{message}</p>}
  </div>;
}
