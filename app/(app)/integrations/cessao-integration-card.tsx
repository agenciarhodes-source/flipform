'use client';
import {useState} from 'react';

type Status={available:boolean;saved:boolean;conflict:boolean;updatedAt:string|null};
export function CessaoIntegrationCard({initial}:{initial:Status}){
  const [status,setStatus]=useState(initial);
  const [key,setKey]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  async function mutate(action:'save'|'remove'){
    if(!status.available||status.conflict||busy)return;
    if(action==='remove'&&!window.confirm('Remover a credencial local de Cessão de Crédito?'))return;
    setBusy(true);setMessage('');
    try{
      const response=await fetch('/api/integrations/cessao-credit/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action==='save'?{action,key}:{action}),cache:'no-store'});
      if(!response.ok)throw Error();
      const next=await response.json() as Status;
      setStatus(next);setMessage(action==='save'?'Credencial criptografada salva. Integração permanece desativada.':'Credencial local removida. A chave externa não foi revogada.');
    }catch{setMessage('Não foi possível concluir. Verifique a autorização e o ambiente.');}
    finally{setKey('');setBusy(false);}
  }
  return <section className="mx-6 rounded-xl border bg-card p-5 space-y-4">
    <div><h2 className="font-semibold">Configuração da API</h2><p className="text-sm text-muted-foreground">Finanças Junqueira · somente leitura · sincronização desativada</p></div>
    <div className="text-sm"><p>Endpoint fixo</p><p className="break-all font-mono">https://financas.junqueiraadv.online/api/cessao/v1</p></div>
    <p role="status" className="text-sm">{status.conflict?'Conflito de configuração; revisão técnica necessária.':!status.available?'Cadastro bloqueado neste ambiente.':status.saved?'Credencial salva — conexão não testada.':'Nenhuma credencial cadastrada.'}</p>
    {status.available&&!status.conflict&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void mutate('save');}}>
      <label className="block text-sm font-medium" htmlFor="cessao-api-key">Chave de API de homologação</label>
      <input className="w-full rounded-md border bg-background px-3 py-2" id="cessao-api-key" type="password" autoComplete="off" maxLength={128} value={key} onChange={e=>setKey(e.target.value)} disabled={busy} required/>
      <div className="flex flex-wrap gap-2"><button className="rounded-md bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50" type="submit" disabled={!key||busy}>Salvar credencial</button>{status.saved&&<button className="rounded-md border px-4 py-2" type="button" disabled={busy} onClick={()=>void mutate('remove')}>Remover credencial</button>}</div>
    </form>}
    {message&&<p role="status" className="text-sm">{message}</p>}
    <div className="border-t pt-4 space-y-2 text-sm"><h3 className="font-medium">Vinculação operacional — pendente</h3><p>Pipeline: Cessão de Crédito</p><p>Atendente responsável: não configurada</p><p>WhatsApp exclusivo: não configurado</p><p>Sincronização e teste de conexão: bloqueados até homologação.</p></div>
  </section>;
}
