import {randomBytes} from 'node:crypto';
import {queryOidcHeaders,verifyQueryProbeOidc} from './query-peer-oidc.mjs';
export const QUERY_PROBE_PATH='/api/query-oidc-probe';
export const QUERY_PROBE_CALLBACK='/api/integrations/gojus/query-oidc-probe/consume';
const suffix='-agenciarhodes-2076s-projects.vercel.app';
const host=(v,p)=>typeof v==='string'&&v.endsWith(suffix)&&new RegExp('^'+p+'-[a-z0-9]+$').test(v.slice(0,-suffix.length))&&!v.slice(0,-suffix.length).endsWith('-staging');
const hex=/^[a-f0-9]{32}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const keys=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===k;
export function queryProbeConfig(env,side,hostname,authenticatedIssuer=''){
  if(!['issuer','worker'].includes(side)||env.GOJUS_QUERY_OIDC_PROBE_ENABLED!=='1'||env.GOJUS_QUERY_OIDC_ENABLED!=='1'||
    env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||
    ['GOJUS_QUERY_LOGIN_ADMISSION_ENABLED','GOJUS_QUERY_VAULT_TRANSPORT_ENABLED','GOJUS_QUERY_WORKER_IDENTITY_ENABLED','GOJUS_QUERY_ORCHESTRATION_ENABLED','GOJUS_TRANSPORT_FIXTURE_ENABLED','GOJUS_PILOT_FIXTURE_ENABLED','FLIP_BROWSER_QA_ENABLED','GOJUS_LOGIN_TEST_ENABLED','GOJUS_LOGIN_CONFIG_ENABLED'].some(k=>env[k]!=='0'))return null;
  // Own immutable hostname is provided by Vercel, not by an env pin requiring a redeploy.
  // Only the nonce-only worker can obtain the issuer hostname from an authenticated packet.
  const issuer=side==='issuer'?env.VERCEL_URL:(env.GOJUS_QUERY_PROBE_ISSUER_HOST||authenticatedIssuer);
  const worker=side==='worker'?env.VERCEL_URL:env.GOJUS_QUERY_PROBE_WORKER_HOST;
  if(!host(issuer,'flipform')||!host(worker,'flip-browser')||hostname!==env.VERCEL_URL)return null;
  if(env.GOJUS_QUERY_PROBE_ISSUER_HOST&&env.GOJUS_QUERY_PROBE_ISSUER_HOST!==issuer)return null;
  if(env.GOJUS_QUERY_PROBE_WORKER_HOST&&env.GOJUS_QUERY_PROBE_WORKER_HOST!==worker)return null;
  const tenantId=side==='issuer'?env.GOJUS_QUERY_OIDC_PROBE_TENANT_ID||'':'';
  if(side==='issuer'&&!uuid.test(tenantId))return null;
  return {issuer,worker,tenantId};
}
// The authenticated UI uses the production app domain. Machine callbacks
// continue to require the immutable deployment host.
export function queryProbeUiConfig(env,hostname){
  if(hostname!=='app.flipform.com.br'&&hostname!==env.VERCEL_URL)return null;
  return queryProbeConfig(env,'issuer',env.VERCEL_URL);
}
export function newQueryProbe(config,now=Date.now()){
  return {issuer:config.issuer,worker:config.worker,runId:randomBytes(16).toString('hex'),issuedAtMs:now,expiresAtMs:now+20_000};
}
export function validQueryProbe(config,p,now=Date.now()){
  return !!config&&keys(p,'expiresAtMs,issuedAtMs,issuer,runId,worker')&&p.issuer===config.issuer&&p.worker===config.worker&&typeof p.runId==='string'&&hex.test(p.runId)&&
    Number.isSafeInteger(p.issuedAtMs)&&Number.isSafeInteger(p.expiresAtMs)&&Number.isSafeInteger(now)&&p.issuedAtMs>0&&p.issuedAtMs<=now&&p.expiresAtMs>now&&p.expiresAtMs-p.issuedAtMs===20_000;
}
export async function readProbeJson(req,limit=2048){
  if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers.get('content-type')||'')||req.bodyUsed||!req.body)return null;
  const length=req.headers.get('content-length');
  if(length!==null&&(!/^[0-9]{1,5}$/.test(length)||Number(length)>limit))return null;
  const reader=req.body.getReader();let timer,size=0;const parts=[];
  try{
    const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1500);});
    for(let i=0;i<64;i++){
      const item=await Promise.race([reader.read(),deadline]);
      if(!item)return null;
      if(item.done)return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,size)));
      size+=item.value.byteLength;if(size>limit)return null;parts.push(item.value);
    }
    return null;
  }catch{return null;}
  finally{clearTimeout(timer);void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{}}
}
export async function queryProbeOutbound({config,packet,runtimeToken,request=fetch,clock=Date.now}){
  try{
    const headers=queryOidcHeaders(runtimeToken);
    if(!headers||!validQueryProbe(config,packet,clock()))return false;
    const url='https://'+config.worker+QUERY_PROBE_PATH;
    const r=await request(url,{method:'POST',headers,body:JSON.stringify(packet),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12_000)});
    if(r.status!==200||r.redirected||r.url!==url){await r.body?.cancel().catch(()=>{});return false;}
    const result=await readProbeJson(r,512);
    return keys(result,'ok,runId,synthetic')&&result.ok===true&&result.synthetic===true&&result.runId===packet.runId&&validQueryProbe(config,packet,clock());
  }catch{return false;}
}
// Nonce-only. Does not import the vault, worker credential protocol, Chromium or sandbox SDK.
export async function queryProbeWorker({env,hostname,peerToken,runtimeToken,packet,request=fetch,clock=Date.now}){
  try{
    const headers=queryOidcHeaders(runtimeToken);
    if(!headers||!host(packet?.issuer,'flipform')||!await verifyQueryProbeOidc({env,peer:'issuer',token:peerToken,request,clock}))return null;
    const config=queryProbeConfig(env,'worker',hostname,packet.issuer);
    if(!config||!validQueryProbe(config,packet,clock()))return null;
    if(!validQueryProbe(config,packet,clock()))return null;
    const url='https://'+config.issuer+QUERY_PROBE_CALLBACK;
    const r=await request(url,{method:'POST',headers,body:JSON.stringify(packet),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});
    if(r.status!==204||r.redirected||r.url!==url||!validQueryProbe(config,packet,clock())){await r.body?.cancel().catch(()=>{});return null;}
    return {ok:true,synthetic:true,runId:packet.runId};
  }catch{return null;}
}
