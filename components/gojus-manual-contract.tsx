'use client';

import {useEffect,useState} from 'react';
import {Button,buttonVariants} from '@/components/ui/button';
import {toast} from 'sonner';
type Situation='adult'|'minor'|'rogo';
type Plan={ready:boolean;reason:string|null;templates:Array<{id:string;name:string}>;fields:string[]};
type View={cases:Array<{conversationId:string;name:string;plans:Record<Situation,Plan>}>;lead:{name:string;phone:string|null;email:string|null;city:string|null;state:string|null;cpfMasked:string|null};drafts:Array<{id:string;name:string;conversationId:string;createdAt:string;expiresAt:string}>};
const automatic=new Set(['CPF','TESE','DATA']);
function defaults(view:View|null,fields:string[]){
  const known:Record<string,string|null|undefined>={'NOME COMPLETO':view?.lead.name,'EMAIL':view?.lead.email,'TELEFONE':view?.lead.phone,'CIDADE':view?.lead.city,'ESTADO':view?.lead.state};
  return Object.fromEntries(fields.filter(k=>!automatic.has(k)).map(k=>[k,known[k]||'']));
}

export function GoJusManualContract({leadId}:{leadId:string}){
  const endpoint='/api/leads/'+encodeURIComponent(leadId)+'/gojus-contract-drafts';
  const [view,setView]=useState<View|null>(null);
  const [opened,setOpened]=useState(false);
  const [conversation,setConversation]=useState('');
  const [situation,setSituation]=useState<Situation|' '>(' ');
  const [values,setValues]=useState<Record<string,string>>({});
  const [confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    setView(null);setOpened(false);setConversation('');setSituation(' ');setValues({});setConfirmed(false);setError('');
    fetch(endpoint,{cache:'no-store'}).then(async r=>r.ok?await r.json() as View:null).then(v=>{if(active)setView(v);}).catch(()=>undefined);
    return()=>{active=false;};
  },[endpoint]);
  const choice=view?.cases.find(c=>c.conversationId===conversation);
  const plan=situation!==' '?choice?.plans[situation]:undefined;
  function selectCase(id:string){
    setConversation(id);setSituation(' ');setValues({});setConfirmed(false);setError('');
  }
  function selectSituation(next:Situation|' '){
    setSituation(next);setValues(defaults(view,next===' '?[]:choice?.plans[next]?.fields||[]));setConfirmed(false);setError('');
  }
  async function generate(){
    if(busy||!plan?.ready||!confirmed||situation===' '||!conversation)return;
    setBusy(true);setError('');
    try{
      const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({conversationId:conversation,situation,templateIds:plan.templates.map(t=>t.id),values,confirmed:true}),cache:'no-store'});
      const data=await res.json();
      if(!res.ok||!Array.isArray(data.drafts))throw Error(data.error||'Não foi possível gerar.');
      setView(old=>old?{...old,drafts:data.drafts}:old);setConfirmed(false);
      toast.success('Rascunhos gerados. Confira cada arquivo antes de assinar.');
    }catch(e){setError(e instanceof Error?e.message:'Não foi possível gerar.');}finally{setBusy(false);}
  }
  if(!view)return null;
  const missing=plan?.fields.some(k=>k==='CPF'?!view.lead.cpfMasked:!automatic.has(k)&&!values[k]?.trim());
  return <section className="rounded-lg border p-3 space-y-3">
    <h3 className="font-medium">Contratos e lançamento GoJus</h3>
    <p className="text-xs text-muted-foreground">Teste manual temporário. A geração usa os modelos Word associados à tese. Não envia mensagens, não altera etapas e não registra casos externos.</p>
    <Button type="button" size="sm" onClick={()=>{setOpened(v=>!v);setConfirmed(false);}}>Gerar contrato</Button>
    {opened&&<div className="space-y-3">
      <label className="block text-sm">Caso e tese
        <select className="mt-1 block w-full rounded border bg-background p-2" disabled={busy} value={conversation} onChange={e=>selectCase(e.target.value)}>
          <option value="">Selecione o caso</option>{view.cases.map((c,i)=><option key={c.conversationId} value={c.conversationId}>{c.name} · Caso {i+1}</option>)}
        </select>
      </label>
      {!view.cases.length&&<p className="text-sm text-muted-foreground">Identifique a tese e a conversa do caso antes de gerar.</p>}
      {choice&&<label className="block text-sm">Forma de assinatura (confirme com o cliente)
        <select className="mt-1 block w-full rounded border bg-background p-2" disabled={busy} value={situation} onChange={e=>selectSituation(e.target.value as Situation|' ')}>
          <option value=" ">Selecione</option><option value="adult">Adulto que assina</option><option value="minor">Menor de idade / representante</option><option value="rogo">A rogo / digital e testemunhas</option>
        </select>
      </label>}
      {plan&&!plan.ready&&<p role="alert" className="text-sm text-red-600">{plan.reason}</p>}
      {plan?.ready&&<>
        <p className="text-sm font-medium">Modelos selecionados</p>
        {plan.templates.map(t=><p key={t.id} className="text-sm text-muted-foreground">{t.name}</p>)}
        <p className="text-xs text-muted-foreground">Nesta primeira versão, confira os dados com os arquivos recebidos. A extração automática dos demais campos ainda não está habilitada. Não preencha informações por suposição.</p>
        {plan.fields.map(k=><label key={k} className="block text-sm">{k}
          {automatic.has(k)?<span className="block text-muted-foreground text-xs">{k==='CPF'?(view.lead.cpfMasked||'CPF do titular não cadastrado'):k==='TESE'?choice?.name:'Data da geração'}</span>:<input className="mt-1 block w-full rounded border bg-background p-2" value={values[k]||''} maxLength={500} disabled={busy} onChange={e=>{setValues(old=>({...old,[k]:e.target.value}));setConfirmed(false);}} required/>}
        </label>)}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy||!!missing} onChange={e=>setConfirmed(e.target.checked)}/>Conferi a tese, os modelos, a identidade e todos os campos com os documentos do caso.</label>
        <Button type="button" size="sm" disabled={busy||!confirmed||!!missing} onClick={()=>void generate()}>{busy?'Gerando…':'Gerar e salvar rascunhos'}</Button>
      </>}
      {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
    </div>}
    {view.drafts.length>0&&<div className="space-y-2">
      <h4 className="text-sm font-medium">Rascunhos disponíveis para revisão</h4>
      {view.drafts.map(d=><div key={d.id} className="flex items-center justify-between gap-2 text-sm"><div><p>{d.name}</p><p className="text-xs text-muted-foreground">{view.cases.find(c=>c.conversationId===d.conversationId)?.name||'Caso anterior'} · expira {new Date(d.expiresAt).toLocaleString('pt-BR')}</p></div><a href={endpoint+'?download='+encodeURIComponent(d.id)} target="_blank" rel="noreferrer" className={buttonVariants({size:'sm',variant:'outline'})}>Abrir / baixar Word</a></div>)}
      <p className="text-xs text-muted-foreground">Rascunhos Word temporários, não assinados. Não substituem o contrato definitivo; baixe e revise antes de enviar.</p>
    </div>}
    <div className="border-t pt-3 space-y-2"><Button type="button" size="sm" disabled>Lançar no GoJus</Button><p className="text-xs text-muted-foreground">Bloqueado até homologar a conexão real, o vínculo dos documentos assinados e o envio do PDF aprovado. Use a Ficha GoJus para preparar a documentação completa quando disponível.</p></div>
  </section>;
}
