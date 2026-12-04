'use client';
import {useState,type ComponentProps} from 'react';
import {CessaoIntegrationCard} from '../(app)/integrations/cessao-integration-card';

const tenant='77d013d1-d7f2-4ee8-b311-d6efed740002';
const email='cessao-developer@example.invalid';
const inputClass='w-full rounded-md border bg-background px-3 py-2';
const buttonClass='rounded-md bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50';
type Status=ComponentProps<typeof CessaoIntegrationCard>['initial'];
type Phase='login'|'select'|'enroll'|'confirm'|'relogin'|'verify'|'connected';

async function post(path:string,data?:object){
  const r=await fetch(path,{method:'POST',cache:'no-store',...(data===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})});
  if(!r.ok)throw Error('request denied');
  return r.json();
}

export function CessaoAccess(){
  const [phase,setPhase]=useState<Phase>('login');
  const [password,setPassword]=useState('');
  const [code,setCode]=useState('');
  const [ticket,setTicket]=useState('');
  const [qr,setQr]=useState('');
  const [manualSecret,setManualSecret]=useState('');
  const [recovery,setRecovery]=useState<string[]>([]);
  const [status,setStatus]=useState<Status|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');

  async function run(fn:()=>Promise<void>){
    if(busy)return;
    setBusy(true);setMessage('');
    try{await fn();}catch{setMessage('Não foi possível concluir. Confira o acesso, a senha, o código ou a validade da autorização.');}
    finally{setBusy(false);}
  }
  async function login(selected:boolean){
    try{
      const result=await post('/api/auth/login',{email,password,...(selected?{tenantId:tenant}:{})});
      if(result.tenantSelectionRequired===true&&!selected&&Array.isArray(result.tenants)&&result.tenants.length===1&&result.tenants[0].id===tenant){setPhase('select');return;}
      if(!selected||result.ok!==true||result.platformAdmin||result.businessGroupAccess)throw Error();
      setPassword('');
      if(result.mfaRequired===true&&typeof result.mfaToken==='string'){
        setTicket(result.mfaToken);setPhase('verify');return;
      }
      setPhase('enroll');
    }catch(e){setPassword('');setPhase('login');throw e;}
  }
  async function setup(){
    const r=await post('/api/auth/mfa/setup');
    if(typeof r.secret!=='string'||typeof r.qrDataUrl!=='string'||!r.qrDataUrl.startsWith('data:image/png;base64,'))throw Error();
    setQr(r.qrDataUrl);setManualSecret(r.secret);setPhase('confirm');
  }
  async function enable(){
    const r=await post('/api/auth/mfa/enable',{code});
    if(r.ok!==true||!Array.isArray(r.recoveryCodes)||!r.recoveryCodes.every((v:unknown)=>typeof v==='string'))throw Error();
    setCode('');setQr('');setManualSecret('');setRecovery(r.recoveryCodes);setPhase('relogin');
  }
  async function verify(){
    try{
      const r=await post('/api/auth/mfa/verify',{mfaToken:ticket,code});
      if(r.ok!==true||r.platformAdmin||r.businessGroupAccess)throw Error();
      setTicket('');setCode('');
      const res=await fetch('/api/integrations/cessao-credit/config',{cache:'no-store'});
      if(!res.ok)throw Error();
      const next=await res.json() as Status;
      if(!next.available)throw Error();
      setStatus(next);setPhase('connected');
    }catch(e){setCode('');throw e;}
  }
  async function reset(){
    await post('/api/auth/logout');
    setPhase('login');setPassword('');setTicket('');setCode('');setQr('');setManualSecret('');setRecovery([]);setStatus(null);
  }

  return <main className="mx-auto max-w-2xl space-y-5 p-6">
    <header><p className="text-sm text-muted-foreground">FlipForm • ambiente exclusivo de homologação</p><h1 className="text-2xl font-semibold">Cessão de Crédito</h1><p className="text-sm text-muted-foreground">Finanças Junqueira — configuração e teste de conexão. Sem importação ou atendimento real.</p></header>
    {phase!=='connected'&&<section className="space-y-4 rounded-xl border bg-card p-5">
      {phase==='login'&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void run(()=>login(false));}}>
        <h2 className="font-semibold">Acesso de desenvolvedor</h2>
        <label className="block text-sm">E-mail<input className={inputClass} value={email} readOnly autoComplete="username"/></label>
        <label className="block text-sm">Senha<input className={inputClass} type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label>
        <button className={buttonClass} disabled={busy||!password}>Entrar</button>
      </form>}
      {phase==='select'&&<div className="space-y-3"><h2 className="font-semibold">Selecione a empresa de homologação</h2><button className={buttonClass} disabled={busy} onClick={()=>void run(()=>login(true))}>Cessão de Crédito — Homologação</button></div>}
      {phase==='enroll'&&<div className="space-y-3"><h2 className="font-semibold">Ative a verificação em duas etapas</h2><p>Use o autenticador no seu celular. O acesso à API exige MFA.</p><button className={buttonClass} disabled={busy} onClick={()=>void run(setup)}>Gerar QR code</button></div>}
      {phase==='confirm'&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void run(enable);}}>
        <h2 className="font-semibold">Escaneie o QR code com o autenticador</h2>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qr} alt="QR code de configuração MFA" width={220} height={220}/>
        <p className="text-sm">Chave manual (privada): <span className="break-all font-mono">{manualSecret}</span></p>
        <label className="block text-sm">Código de 6 dígitos<input className={inputClass} value={code} onChange={e=>setCode(e.target.value)} autoComplete="one-time-code" inputMode="numeric" maxLength={6} required/></label>
        <button className={buttonClass} disabled={busy||!/^\d{6}$/.test(code)}>Confirmar MFA</button>
      </form>}
      {phase==='relogin'&&<div className="space-y-3"><h2 className="font-semibold">MFA ativado</h2><p>Guarde os códigos de recuperação em local seguro. Entre novamente e use o próximo código do autenticador.</p><div className="grid grid-cols-2 gap-2 font-mono text-sm">{recovery.map(v=><span key={v}>{v}</span>)}</div><button className={buttonClass} disabled={busy} onClick={()=>void run(reset)}>Guardei os códigos — entrar novamente</button></div>}
      {phase==='verify'&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void run(verify);}}><h2 className="font-semibold">Verificação em duas etapas</h2><label className="block text-sm">Código do autenticador<input className={inputClass} value={code} onChange={e=>setCode(e.target.value)} autoComplete="one-time-code" maxLength={20} required/></label><button className={buttonClass} disabled={busy||!code}>Verificar</button></form>}
    </section>}
    {phase==='connected'&&status&&<CessaoIntegrationCard initial={{...status,bindingAvailable:false}}/>}
    {message&&<p role="alert" className="text-sm text-red-700">{message}</p>}
    {phase!=='login'&&phase!=='relogin'&&<button className="rounded-md border px-4 py-2" disabled={busy} onClick={()=>void run(reset)}>Sair / reiniciar acesso</button>}
  </main>;
}
