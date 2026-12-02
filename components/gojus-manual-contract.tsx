'use client';

import {useEffect,useState} from 'react';
import {Button,buttonVariants} from '@/components/ui/button';
import {toast} from 'sonner';
import {GoJusManualSigning,type SigningView} from './gojus-manual-signing';
type Situation='adult'|'minor'|'rogo';
type Plan={ready:boolean;reason:string|null;templates:Array<{id:string;name:string}>;fields:string[]};
type Source={id:string;label:string};
type ReadReview={fields:Record<string,{attachmentId:string;page:number;value:string}>;warnings:string[];cpfStatus:'match'|'conflict'|'missing'|'unregistered';cpfCandidate:string|null;cpfSource:{attachmentId:string;page:number}|null};
type View={signing?:SigningView;extractionEnabled?:boolean;cases:Array<{conversationId:string;name:string;plans:Record<Situation,Plan>}>;lead:{name:string;phone:string|null;email:string|null;city:string|null;state:string|null;cpfMasked:string|null};drafts:Array<{id:string;name:string;conversationId:string;createdAt:string;expiresAt:string;batchId?:string;situation?:string}>};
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
  const [sources,setSources]=useState<Source[]|null>(null);
  const [identityId,setIdentityId]=useState('');
  const [addressId,setAddressId]=useState('');
  const [review,setReview]=useState<ReadReview|null>(null);
  function resetReading(){setSources(null);setIdentityId('');setAddressId('');setReview(null);}
  useEffect(()=>{
    let active=true;
    setView(null);setOpened(false);setConversation('');setSituation(' ');setValues({});setConfirmed(false);setError('');resetReading();
    fetch(endpoint,{cache:'no-store'}).then(async r=>r.ok?await r.json() as View:null).then(v=>{if(active)setView(v);}).catch(()=>undefined);
    return()=>{active=false;};
  },[endpoint]);
  const choice=view?.cases.find(c=>c.conversationId===conversation);
  const plan=situation!==' '?choice?.plans[situation]:undefined;
  function selectCase(id:string){
    setConversation(id);setSituation(' ');setValues({});setConfirmed(false);setError('');resetReading();
  }
  function selectSituation(next:Situation|' '){
    setSituation(next);setValues(defaults(view,next===' '?[]:choice?.plans[next]?.fields||[]));setConfirmed(false);setError('');resetReading();
  }
  async function loadSources(){
    if(busy||!plan?.ready||situation===' '||!conversation)return;
    setBusy(true);setError('');resetReading();setConfirmed(false);setValues(defaults(view,plan.fields));
    try{
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'sources',conversationId:conversation,situation}),cache:'no-store'});
      const data=await r.json();if(!r.ok||!Array.isArray(data.sources))throw Error(data.error||'Documentos indisponíveis.');
      const rows:Source[]=data.sources;setSources(rows);
      const identity=rows.filter(v=>/\b(rg|cnh|identidade)\b|identifica[cç][aã]o/i.test(v.label));
      const address=rows.filter(v=>/resid[eê]ncia|endere[cç]o/i.test(v.label));
      if(identity.length===1)setIdentityId(identity[0]!.id);if(address.length===1)setAddressId(address[0]!.id);
    }catch(e){setError(e instanceof Error?e.message:'Não foi possível listar os documentos.');}finally{setBusy(false);}
  }
  async function readFields(){
    if(busy||!plan?.ready||situation===' '||!identityId||!addressId||identityId===addressId)return;
    if(!window.confirm('Confirma que estes são os documentos do titular? Os dois arquivos selecionados serão processados pelo provedor de IA, com consumo de créditos, para sugerir dados do contrato.'))return;
    setBusy(true);setError('');setConfirmed(false);setReview(null);setValues(defaults(view,plan.fields));
    try{
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'extract',conversationId:conversation,situation,identityId,addressId,confirmed:true}),cache:'no-store'});
      const data=await r.json();if(!r.ok||!data.fields||!Array.isArray(data.warnings))throw Error(data.error||'Leitura indisponível.');
      const result:ReadReview=data;setReview(result);
      const next=defaults(view,plan.fields);
      // A failed document reading must not masquerade as extracted identity or residence data.
      for(const k of ['NOME COMPLETO','RG','DATA DE NASCIMENTO','CIDADE','ESTADO','ENDERECO','BAIRRO','CEP','NACIONALIDADE','ESTADO CIVIL','PROFISSAO'])if(k in next)next[k]='';
      for(const [key,field] of Object.entries(result.fields))if(key in next)next[key]=field.value;
      setValues(next);
    }catch(e){setError(e instanceof Error?e.message:'Não foi possível ler os documentos.');}finally{setBusy(false);}
  }
  async function generate(){
    if(busy||!plan?.ready||!confirmed||situation===' '||!conversation||review?.cpfStatus==='conflict')return;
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
    <Button type="button" size="sm" disabled={busy} onClick={()=>{setOpened(v=>!v);setConfirmed(false);}}>Gerar contrato</Button>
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
        {view.extractionEnabled&&<div className="rounded border p-3 space-y-2">
          <p className="text-sm font-medium">Leitura dos documentos pela IA</p>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void loadSources()}>Selecionar documentos para leitura</Button>
          {sources&&<>
            <label className="block text-sm">Documento de identidade do titular<select className="mt-1 block w-full rounded border bg-background p-2" value={identityId} disabled={busy} onChange={e=>{setIdentityId(e.target.value);setReview(null);setValues(defaults(view,plan.fields));setConfirmed(false);}}><option value="">Selecione</option>{sources.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
            <label className="block text-sm">Comprovante de residência<select className="mt-1 block w-full rounded border bg-background p-2" value={addressId} disabled={busy} onChange={e=>{setAddressId(e.target.value);setReview(null);setValues(defaults(view,plan.fields));setConfirmed(false);}}><option value="">Selecione</option>{sources.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
            <Button type="button" size="sm" disabled={busy||!identityId||!addressId||identityId===addressId} onClick={()=>void readFields()}>{busy?'Processando…':'Ler documentos e preencher campos'}</Button>
          </>}
          {review&&<div className="space-y-1" role="status">
            {review.cpfStatus==='match'&&<p className="text-sm">CPF do documento confere com o cadastro protegido.</p>}
            {review.cpfStatus==='unregistered'&&<p className="text-sm">CPF identificado: {review.cpfCandidate}. Cadastre-o na seção CPF do lead após conferir o documento original e reabra esta aba.</p>}
            {review.cpfSource&&<p className="text-xs text-muted-foreground">CPF · <a className={buttonVariants({size:'sm',variant:'outline',className:'h-auto min-h-8 whitespace-normal text-left'})} href={'/api/leads/'+encodeURIComponent(leadId)+'/attachments/'+encodeURIComponent(review.cpfSource.attachmentId)} target="_blank" rel="noreferrer">Documento de identidade</a> · página {review.cpfSource.page}</p>}
            {review.warnings.map(w=><p key={w} className="text-xs text-amber-700">{w}</p>)}
          </div>}
          <p className="text-xs text-muted-foreground">Sugestões não substituem conferência. Dados ausentes, conflitantes ou de representantes exigem revisão manual. A leitura não altera o cadastro.</p>
        </div>}
        <p className="text-xs text-muted-foreground">Confira os dados com os arquivos recebidos. Não preencha informações por suposição.</p>
        {plan.fields.map(k=><label key={k} className="block text-sm">{k}
          {automatic.has(k)?<span className="block text-muted-foreground text-xs">{k==='CPF'?(view.lead.cpfMasked||'CPF do titular não cadastrado'):k==='TESE'?choice?.name:'Data da geração'}</span>:<input className="mt-1 block w-full rounded border bg-background p-2" value={values[k]||''} maxLength={500} disabled={busy} onChange={e=>{setValues(old=>({...old,[k]:e.target.value}));setConfirmed(false);}} required/>}
          {review?.fields[k]&&<span className="block text-xs text-muted-foreground">{values[k]===review.fields[k]!.value?'Sugestão da IA':'Editado pela equipe'} · <a className={buttonVariants({size:'sm',variant:'outline',className:'h-auto min-h-8 whitespace-normal text-left'})} href={'/api/leads/'+encodeURIComponent(leadId)+'/attachments/'+encodeURIComponent(review.fields[k]!.attachmentId)} target="_blank" rel="noreferrer">{sources?.find(f=>f.id===review.fields[k]!.attachmentId)?.label||'Documento de origem'}</a> · página {review.fields[k]!.page}</span>}
        </label>)}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy||!!missing||review?.cpfStatus==='conflict'} onChange={e=>setConfirmed(e.target.checked)}/>Conferi a tese, os modelos, a identidade e todos os campos com os documentos do caso.</label>
        <Button type="button" size="sm" disabled={busy||!confirmed||!!missing||review?.cpfStatus==='conflict'} onClick={()=>void generate()}>{busy?'Gerando…':'Gerar e salvar rascunhos'}</Button>
      </>}
      {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
    </div>}
    {view.drafts.length>0&&<div className="space-y-2">
      <h4 className="text-sm font-medium">Rascunhos disponíveis para revisão</h4>
      {view.drafts.map(d=><div key={d.id} className="flex items-center justify-between gap-2 text-sm"><div><p>{d.name}</p><p className="text-xs text-muted-foreground">{view.cases.find(c=>c.conversationId===d.conversationId)?.name||'Caso anterior'} · expira {new Date(d.expiresAt).toLocaleString('pt-BR')}</p></div><a href={endpoint+'?download='+encodeURIComponent(d.id)} target="_blank" rel="noreferrer" className={buttonVariants({size:'sm',variant:'outline'})}>Abrir / baixar Word</a></div>)}
      <p className="text-xs text-muted-foreground">Rascunhos Word temporários, não assinados. Não substituem o contrato definitivo; baixe e revise antes de enviar.</p>
    </div>}
    {view.signing?.enabled&&<GoJusManualSigning key={leadId+'-signing'} leadId={leadId} endpoint={endpoint} drafts={view.drafts} view={view.signing} onChange={signing=>setView(old=>old?{...old,signing}:old)} busy={busy} onBusy={setBusy}/>}
    <div className="border-t pt-3 space-y-2"><Button type="button" size="sm" disabled>Lançar no GoJus</Button><p className="text-xs text-muted-foreground">Bloqueado até homologar a conexão real, o vínculo dos documentos assinados e o envio do PDF aprovado. Use a Ficha GoJus para preparar a documentação completa quando disponível.</p></div>
  </section>;
}
