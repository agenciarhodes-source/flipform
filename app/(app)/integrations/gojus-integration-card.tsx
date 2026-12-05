'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LockKeyhole, ShieldCheck } from 'lucide-react';
import {useState,useRef,useEffect} from 'react';
import {toast} from 'sonner';

function GoJusLogo() {
  return <span className="flex h-12 w-14 shrink-0 items-center justify-center rounded-xl border bg-white p-1">
    {/* Logo cropped from the supplied GoJus login screenshot. No remote requests. */}
    <img src="/gojus-logo.svg" alt="GoJus" className="h-auto w-full" width={95} height={36} />
  </span>;
}
type Account={memberId:string;name:string;saved:boolean;status:string;updatedAt:string|null};
type LoginStatus={probeAvailable?:boolean;pilotAvailable?:boolean;available:boolean;testAvailable:boolean;url:string;accounts:Account[];queryAccount?:Omit<Account,'memberId'>};
export function GoJusIntegrationCard() {
  const [status,setStatus]=useState<LoginStatus|null>(null);
  const [selected,setSelected]=useState('');
  const [querySelected,setQuerySelected]=useState(false);
  const [busy,setBusy]=useState(false);
  const email=useRef<HTMLInputElement>(null);
  const password=useRef<HTMLInputElement>(null);
  const account=querySelected?status?.queryAccount:status?.accounts.find(a=>a.memberId===selected);
  function clear(){if(password.current)password.current.value='';if(email.current)email.current.value='';}
  useEffect(()=>{let active=true;
    fetch('/api/integrations/gojus',{cache:'no-store'}).then(async r=>r.ok?await r.json():null).then(data=>{if(active)setStatus(data);}).catch(()=>{if(active)setStatus(null);});
    return()=>{active=false;};
  },[]);
  async function verifyBrowserConnection(){
    if(busy||!status?.probeAvailable)return;
    setBusy(true);
    try{
      const res=await fetch('/api/integrations/gojus/query-oidc-probe',{method:'POST',cache:'no-store'});
      const data=await res.json();
      if(!res.ok||data.ok!==true||data.oidcRoundTrip!==true||data.externalLogin!==false||data.vmStarted!==false){
        toast.error(res.status===429?'Aguarde dois minutos antes de testar novamente.':'A conexão não foi validada. Confira a sessão de Desenvolvedor e o MFA recente.');
        return;
      }
      toast.success('Conexão entre FlipForm e Flip Browser validada.');
    }catch{toast.error('Não foi possível concluir o teste de conexão.');}
    finally{setBusy(false);}
  }
  async function testAutomatedLogin(){
    if(busy||!status?.pilotAvailable||!status.queryAccount?.saved)return;
    if(!window.confirm('Executar um único login de homologação com a conta de consultas cadastrada?'))return;
    setBusy(true);
    const changeGate=(action:'arm'|'stop')=>fetch('/api/integrations/gojus/query-run/gate',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action}),cache:'no-store',
    });
    try{
      const gate=await changeGate('arm');
      if(!gate.ok||(await gate.json()).ok!==true){
        toast.error('Piloto indisponível. Confira a autorização e o MFA recente.');
        return;
      }
      try{
        const response=await fetch('/api/integrations/gojus/query-run',{method:'POST',cache:'no-store'});
        const result=await response.json();
        if(response.ok&&result.ok===true&&result.result==='login_ok'&&result.vmStopped===true){
          toast.success('Login automatizado do GoJus validado. Sessão do worker encerrada.');
        }else{
          toast.error('O login automatizado não foi validado.');
        }
      }finally{
        try{
          const stop=await changeGate('stop');
          if(!stop.ok||(await stop.json()).gateClosed!==true)throw Error();
        }catch{toast.error('Não foi possível confirmar o encerramento do piloto.');}
      }
    }catch{toast.error('Não foi possível concluir o piloto de login.');}
    finally{setBusy(false);}
  }
  async function verifyVault(){
    if(busy||!status?.available||!status.queryAccount?.saved||status.queryAccount.status==='conflict')return;
    setBusy(true);
    try{
      const res=await fetch('/api/integrations/gojus/query-vault/verify',{method:'POST',cache:'no-store'});
      const data=await res.json();
      if(!res.ok||data.ok!==true||data.externalLogin!==false)throw Error('Não foi possível validar o cofre.');
      toast.success('Cofre validado. Nenhum login foi realizado no GoJus.');
    }catch{toast.error('Não foi possível validar o cofre. Confira a autorização e tente novamente.');}
    finally{setBusy(false);}
  }
  async function act(action:'save'|'remove'){
    if(busy||!status?.available||!account||account.status==='conflict')return;
    if(action==='save'&&(!email.current?.value||!password.current?.value)){toast.error('Informe o e-mail e a senha da conta autorizada.');return;}
    if(!window.confirm(action==='save'?(querySelected?'Confirma autorização para guardar a conta exclusiva de consultas da IA?':'Confirma autorização para guardar a conta GoJus deste atendente?'):'Remover esta credencial local?'))return;
    const target=querySelected?{scope:'ai_query'}:{memberId:selected};
    const body=action==='save'?{action,...target,url:status.url,email:email.current?.value,password:password.current?.value}:{action,...target};
    setBusy(true);
    try{
      const res=await fetch('/api/integrations/gojus',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'});
      const data=await res.json();
      if(!res.ok)throw Error(data.error||'Operação indisponível.');
      setStatus(data);toast.success(action==='save'?'Credencial individual salva.':'Credencial local removida.');
    }catch(e){toast.error(e instanceof Error?e.message:'Operação indisponível.');}
    finally{clear();setBusy(false);}
  }
  return <section id="gojus-connection" className="scroll-mt-24 px-6 pb-6 max-w-7xl">
    <div className="rounded-xl border bg-card p-5 space-y-4">
      <header className="flex items-center gap-3"><GoJusLogo/><div className="flex-1"><h2 className="font-semibold">Configuração GoJus</h2><p className="text-sm text-muted-foreground">Acesso por navegador · consultas da IA e contas individuais</p></div></header>
      <p className="rounded-md border p-3 text-sm text-muted-foreground">{status?.available?'Cadastre apenas contas expressamente autorizadas para uso pelo robô.':'Configuração bloqueada até a autorização do ambiente. Não informe credenciais.'}</p>
      {status?.probeAvailable&&<Button type="button" variant="outline" disabled={busy} onClick={()=>void verifyBrowserConnection()}>Testar conexão do Flip Browser</Button>}
      <div className="space-y-2"><Label htmlFor="gojus-login-url">URL de acesso</Label><Input id="gojus-login-url" value={status?.url||''} readOnly autoComplete="off"/></div>
      {status?.queryAccount&&<div className="space-y-2"><h3 className="font-medium">Conta da IA — Consultas globais</h3>
        <p className="text-xs text-muted-foreground">Uma conta para Helena e Camila, restrita ao escritório e destinada a consultas. Use preferencialmente um acesso GoJus dedicado, somente leitura. Execução e consultas reais ainda bloqueadas.</p>
        <div className="flex items-center justify-between gap-3 rounded-md border p-3">
          <div><p className="text-sm font-medium">{status.queryAccount.name}</p><p className="text-xs text-muted-foreground">{status.queryAccount.status==='conflict'?'Revisão necessária':status.queryAccount.saved?'Credencial salva — login não testado':'Sem credenciais'}</p></div>
          {status.pilotAvailable&&status.queryAccount.saved&&status.queryAccount.status!=='conflict'&&<Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void testAutomatedLogin()}>Homologar login GoJus</Button>}
          {status.queryAccount.saved&&<Button type="button" size="sm" variant="outline" disabled={busy||!status.available||status.queryAccount.status==='conflict'} onClick={()=>void verifyVault()}>Validar cofre</Button>}
          <Button type="button" size="sm" variant={querySelected?'default':'outline'} disabled={busy} onClick={()=>{clear();setSelected('');setQuerySelected(true);}}>Configurar</Button>
        </div>
      </div>}
      <div className="space-y-2"><h3 className="font-medium">Contas dos atendentes</h3>
        {status&&status.accounts.length===0&&<p className="text-sm text-muted-foreground">Nenhum atendente ativo nesta empresa.</p>}
        {status?.accounts.map(a=><div key={a.memberId} className="flex items-center justify-between gap-3 rounded-md border p-3">
          <div><p className="text-sm font-medium">{a.name}</p><p className="text-xs text-muted-foreground">{a.status==='conflict'?'Revisão necessária':a.saved?'Credencial salva — login não testado':'Sem credenciais'}{a.updatedAt?' · '+new Date(a.updatedAt).toLocaleString('pt-BR'):''}</p></div>
          <Button type="button" size="sm" variant={selected===a.memberId?'default':'outline'} disabled={busy} onClick={()=>{clear();setQuerySelected(false);setSelected(a.memberId);}}>Configurar</Button>
        </div>)}
      </div>
      {account&&<div className="space-y-3 border-t pt-4"><h3 className="font-medium">Conta de {account.name}</h3>
        <fieldset disabled={!status?.available||busy||account.status==='conflict'} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="gojus-login-email">E-mail de acesso ao GoJus</Label><Input id="gojus-login-email" ref={email} type="email" placeholder="E-mail da conta autorizada" autoComplete="off"/></div>
          <div className="space-y-2"><Label htmlFor="gojus-login-password">Senha</Label><div className="relative"><Input id="gojus-login-password" ref={password} type="password" placeholder="••••••••••••" autoComplete="new-password" className="pr-10"/><LockKeyhole className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true"/></div></div>
          <Button type="button" onClick={()=>void act('save')}>{querySelected?'Salvar credencial de consultas':'Salvar credenciais do atendente'}</Button>
          {account.saved&&<Button type="button" variant="outline" onClick={()=>void act('remove')}>Remover credencial local</Button>}
        </fieldset>
      </div>}
      <p className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-4 w-4" aria-hidden="true"/> Credenciais criptografadas, nunca devolvidas ao navegador. Não representa sessão ativa. Teste real ainda desativado.</p>
    </div>
  </section>;
}
