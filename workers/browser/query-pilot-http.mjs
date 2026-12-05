import {createPrivateKey,createPublicKey,randomBytes,sign,verify} from 'node:crypto';
import {queryOidcHeaders,verifyQueryReleaseOidc} from './query-peer-oidc.mjs';
import {registerQueryWorker,openRegisteredQueryOnce} from './query-worker-identity.mjs';
import {readProbeJson} from './query-oidc-probe.mjs';
import {queryRuntimeConfig,runQueryVm,stopQueryVmPass} from './query-pilot-runtime.mjs';
export const QUERY_RUN_PATH='/api/query-run';
export const QUERY_STOP_PATH='/api/query-stop';
export const QUERY_EXCHANGE_PATH='/api/integrations/gojus/query-run/exchange';
const suffix='-agenciarhodes-2076s-projects.vercel.app';
const host=(v,p)=>typeof v==='string'&&v.endsWith(suffix)&&new RegExp('^'+p+'-[a-z0-9]+$').test(v.slice(0,-suffix.length))&&!v.slice(0,-suffix.length).endsWith('-staging');
const keys=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===k;
const deny=()=>Error('Query unavailable');
const activeFlags=['GOJUS_QUERY_LOGIN_ADMISSION_ENABLED','GOJUS_QUERY_VAULT_TRANSPORT_ENABLED','GOJUS_QUERY_WORKER_IDENTITY_ENABLED','GOJUS_QUERY_ORCHESTRATION_ENABLED','GOJUS_QUERY_OIDC_ENABLED','GOJUS_QUERY_EXTERNAL_LOGIN_ENABLED','GOJUS_QUERY_EGRESS_VERIFIED'];
const offFlags=['GOJUS_QUERY_OIDC_PROBE_ENABLED','GOJUS_TRANSPORT_FIXTURE_ENABLED','GOJUS_PILOT_FIXTURE_ENABLED','FLIP_BROWSER_QA_ENABLED','GOJUS_LOGIN_TEST_ENABLED','GOJUS_LOGIN_CONFIG_ENABLED'];
export function queryRuntimePerimeter(env,side,hostname,stop=false){
  if(!['issuer','worker'].includes(side)||env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||
    env.GOJUS_QUERY_OIDC_ENABLED!=='1'||env.GOJUS_QUERY_RELEASE_KEYS_VERIFIED!=='1'||offFlags.some(k=>env[k]!=='0')||(!stop&&activeFlags.some(k=>env[k]!=='1')))return false;
  const own=side==='issuer'?'flipform':'flip-browser';
  return host(env.VERCEL_URL,own)&&hostname===env.VERCEL_URL;
}
// Human actions use the official app domain. Worker traffic and callbacks
// remain tied to the immutable deployment hostname.
export function queryPilotIssuerUiHost(env,hostname){
  return env.VERCEL==='1'&&env.VERCEL_ENV==='production'&&host(env.VERCEL_URL,'flipform')&&
    (hostname==='app.flipform.com.br'||hostname===env.VERCEL_URL);
}
export function queryPilotIssuerUiAllowed(env,hostname){
  return queryPilotIssuerUiHost(env,hostname)&&queryRuntimePerimeter(env,'issuer',env.VERCEL_URL);
}
function key(raw,kind){
  const n=kind==='private'?48:44;
  if(typeof raw!=='string'||raw.length!==Math.ceil(n*4/3)||!/^[A-Za-z0-9_-]+$/.test(raw))throw deny();
  const der=Buffer.from(raw,'base64url');
  try{
    if(der.length!==n||der.toString('base64url')!==raw)throw deny();
    const k=kind==='private'?createPrivateKey({key:der,format:'der',type:'pkcs8'}):createPublicKey({key:der,format:'der',type:'spki'});
    if(k.asymmetricKeyType!=='ed25519')throw deny();return k;
  }finally{der.fill(0);}
}
// Runtime token is explicitly supplied by the Vercel function's platform-injected request header.
// No build-token fallback; never forward the incoming peer token as our own identity.
async function post(hostname,path,body,token,request,timeout,limit=16384){
  const headers=queryOidcHeaders(token);
  if(!headers)throw deny();
  const url='https://'+hostname+path;
  const r=await request(url,{method:'POST',headers,body:JSON.stringify(body),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(timeout)});
  if(r.status!==200||r.redirected||r.url!==url){await r.body?.cancel().catch(()=>{});throw deny();}
  const value=await readProbeJson(r,limit);if(!value)throw deny();return value;
}
export async function dispatchQueryRun({env,prepared,runtimeToken=/** @type {string | null} */ (null),request=fetch}){
  try{
    if(!queryRuntimePerimeter(env,'issuer',env.VERCEL_URL)||!host(env.GOJUS_QUERY_WORKER_HOST,'flip-browser')||!prepared)return null;
    const result=await post(env.GOJUS_QUERY_WORKER_HOST,QUERY_RUN_PATH,{request:prepared.request,proof:prepared.proof},runtimeToken,request,85_000,512);
    if(!keys(result,'result,runId,vmStopped')||result.runId!==prepared.scope.runId||!['login_ok','manual_required','unavailable'].includes(result.result)||typeof result.vmStopped!=='boolean')return null;
    return result;
  }catch{return null;}
}
export async function handleQueryRun({env,hostname,peerToken,body,createSandbox,runtimeToken=/** @type {string | null} */ (null),request=fetch,clock=Date.now}){
  try{
    if(!queryRuntimePerimeter(env,'worker',hostname)||!keys(body,'proof,request')||!keys(body.proof,'mfaVerifiedAt,sessionVersion')||
      !Number.isSafeInteger(body.proof.mfaVerifiedAt)||!Number.isSafeInteger(body.proof.sessionVersion)||
      !await verifyQueryReleaseOidc({env,peer:'issuer',token:peerToken,request,clock}))return null;
    const config=queryRuntimeConfig(env);if(!config||!queryOidcHeaders(runtimeToken))return null;
    const issuerHost=body.request?.challenge?.issuerHost;
    if(!host(issuerHost,'flipform'))return null;
    const issuerKey=key(env.GOJUS_QUERY_ISSUER_PUBLIC_KEY,'public'),workerSigningKey=key(env.GOJUS_QUERY_WORKER_SIGNING_KEY,'private');
    const registered=registerQueryWorker({request:body.request,issuerHost,workerHost:hostname,issuerKey,workerSigningKey,clock});
    const runId=registered.registration.challenge.scope.runId;
    const token=runtimeToken;
    const packet=await post(issuerHost,QUERY_EXCHANGE_PATH,{phase:'issue',registration:registered.registration,proof:body.proof},token,request,6500);
    let result={result:'unavailable',vmStopped:false};
    const opened=await openRegisteredQueryOnce({registered,packet,issuerKey,workerSigningKey,clock,
      requestConsume:(registration,claim)=>post(issuerHost,QUERY_EXCHANGE_PATH,{phase:'consume',registration,claim,proof:body.proof},token,request,6500),
      handle:async plain=>{result=await runQueryVm({config,runId,plain,createSandbox});}
    });
    return opened?{...result,runId}:null;
  }catch{return null;}
}
// Stop request has its own domain and cannot authorize execution.
function stopBytes(c,now){
  if(!keys(c,'expiresAtMs,issuedAtMs,issuerHost,nonce,workerHost')||!host(c.issuerHost,'flipform')||!host(c.workerHost,'flip-browser')||
    typeof c.nonce!=='string'||!/^[a-f0-9]{32}$/.test(c.nonce)||![c.issuedAtMs,c.expiresAtMs,now].every(Number.isSafeInteger)||c.issuedAtMs<=0||c.issuedAtMs>now||c.expiresAtMs<=now||c.expiresAtMs-c.issuedAtMs!==20_000)throw deny();
  return Buffer.from(JSON.stringify(['gojus-query-stop:v1',c.issuerHost,c.workerHost,c.nonce,c.issuedAtMs,c.expiresAtMs]));
}
export async function dispatchQueryStop({env,runtimeToken=/** @type {string | null} */ (null),request=fetch,clock=Date.now}){
  try{
    if(!queryRuntimePerimeter(env,'issuer',env.VERCEL_URL,true)||!host(env.GOJUS_QUERY_WORKER_HOST,'flip-browser'))return null;
    const now=clock(),claim={issuerHost:env.VERCEL_URL,workerHost:env.GOJUS_QUERY_WORKER_HOST,nonce:randomBytes(16).toString('hex'),issuedAtMs:now,expiresAtMs:now+20_000};
    const signature=sign(null,stopBytes(claim,now),key(env.GOJUS_QUERY_ISSUER_SIGNING_KEY,'private')).toString('base64url');
    const result=await post(claim.workerHost,QUERY_STOP_PATH,{claim,signature},runtimeToken,request,55_000,512);
    return keys(result,'failed,ok,stopped,verificationRequired')&&typeof result.ok==='boolean'&&result.verificationRequired===true&&Number.isSafeInteger(result.stopped)&&result.stopped>=0&&Number.isSafeInteger(result.failed)&&result.failed>=0?result:null;
  }catch{return null;}
}
export async function handleQueryStop({env,hostname,peerToken,body,list,get,sleep,request=fetch,clock=Date.now}){
  try{
    if(!queryRuntimePerimeter(env,'worker',hostname,true)||!keys(body,'claim,signature')||body.claim?.workerHost!==hostname||
       !await verifyQueryReleaseOidc({env,peer:'issuer',token:peerToken,request,clock}))return null;
    if(typeof body.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(body.signature))return null;
    const signature=Buffer.from(body.signature,'base64url');
    if(signature.length!==64||signature.toString('base64url')!==body.signature||!verify(null,stopBytes(body.claim,clock()),key(env.GOJUS_QUERY_ISSUER_PUBLIC_KEY,'public'),signature))return null;
    const first=await stopQueryVmPass(list,get);await sleep(22000);const second=await stopQueryVmPass(list,get);
    const failed=first.failed+second.failed;return {ok:failed===0,stopped:first.stopped+second.stopped,failed,verificationRequired:true};
  }catch{return null;}
}
