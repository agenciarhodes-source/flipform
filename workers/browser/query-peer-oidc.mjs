import {createPublicKey,verify} from 'node:crypto';

// Dedicated application-side validation, in addition to Vercel Trusted Sources.
// Team issuer mode only. Configuration is server-owned; never use IDs/URLs from token claims.
const team='agenciarhodes-2076s-projects';
const issuer='https://oidc.vercel.com/'+team;
const audience='https://vercel.com/'+team;
export const QUERY_OIDC_JWKS_URL=issuer+'/.well-known/jwks';
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const projectId=/^prj_[A-Za-z0-9]{8,128}$/;
const ownerId=/^team_[A-Za-z0-9]{8,128}$/;
const deploymentId=/^dpl_[A-Za-z0-9]{8,128}$/;
const deny=()=>Error('Query peer unavailable');
function decode(s,max){
  if(typeof s!=='string'||s.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(s))throw deny();
  const b=Buffer.from(s,'base64url');
  if(!b.length||b.length>max||b.toString('base64url')!==s)throw deny();
  return b;
}
function parse(s,max){
  const v=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(s,max)));
  if(!v||typeof v!=='object'||Array.isArray(v))throw deny();
  return v;
}
function policy(env,peer,mode='strict'){
  if(env.GOJUS_QUERY_OIDC_ENABLED!=='1'||env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||
    env.GOJUS_TRANSPORT_FIXTURE_ENABLED!=='0'||env.GOJUS_PILOT_FIXTURE_ENABLED!=='0'||
    env.FLIP_BROWSER_QA_ENABLED!=='0'||env.GOJUS_LOGIN_TEST_ENABLED!=='0'||env.GOJUS_LOGIN_CONFIG_ENABLED!=='0')return null;
  if(!['issuer','worker'].includes(peer))return null;
  const own=peer==='issuer'?'flip-browser':'flipform';
  const name=peer==='issuer'?'flipform':'flip-browser';
  const ownHost=env.VERCEL_URL||'';
  const suffix='-agenciarhodes-2076s-projects.vercel.app';
  if(!ownHost.endsWith(suffix)||!new RegExp('^'+own+'-[a-z0-9]+$').test(ownHost.slice(0,-suffix.length))||ownHost.slice(0,-suffix.length).endsWith('-staging'))return null;
  const owner=env.GOJUS_QUERY_OIDC_TEAM_ID||'';
  const project=env[peer==='issuer'?'GOJUS_QUERY_OIDC_ISSUER_PROJECT_ID':'GOJUS_QUERY_OIDC_WORKER_PROJECT_ID']||'';
  const deployment=env[peer==='issuer'?'GOJUS_QUERY_OIDC_ISSUER_DEPLOYMENT_ID':'GOJUS_QUERY_OIDC_WORKER_DEPLOYMENT_ID']||'';
  if(!ownerId.test(owner)||!projectId.test(project))return null;
  if(mode==='probe'){
    if(env.GOJUS_QUERY_OIDC_PROBE_ENABLED!=='1'||['GOJUS_QUERY_LOGIN_ADMISSION_ENABLED','GOJUS_QUERY_VAULT_TRANSPORT_ENABLED','GOJUS_QUERY_WORKER_IDENTITY_ENABLED','GOJUS_QUERY_ORCHESTRATION_ENABLED'].some(k=>env[k]!=='0'))return null;
    // Vercel documents project_id, not deployment_id. This branch is for nonce-only probes.
    return {name,owner,project,deployment:null};
  }
  if(mode==='release'){
    if(env.GOJUS_QUERY_RELEASE_KEYS_VERIFIED!=='1'||env.GOJUS_QUERY_OIDC_PROBE_ENABLED!=='0')return null;
    return {name,owner,project,deployment:null};
  }
  if(!deploymentId.test(deployment))return null;
  return {name,owner,project,deployment};
}
async function readKeys(request){
  const response=await request(QUERY_OIDC_JWKS_URL,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(3000),headers:{Accept:'application/json'}});
  if(response.status!==200||response.redirected||response.url!==QUERY_OIDC_JWKS_URL||response.headers.get('content-type')?.split(';')[0]!=='application/json'||!response.body){await response.body?.cancel().catch(()=>{});throw deny();}
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536)throw deny();chunks.push(value);}
  }finally{await reader.cancel().catch(()=>{});}
  const v=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
  if(!Array.isArray(v?.keys)||v.keys.length<1||v.keys.length>32)throw deny();
  return v.keys;
}
// Both sides must verify a peer token from a dedicated application header.
// This verifies identity; the per-run signed challenge and durable consume prevent replay.
// It does not authenticate a browser session or replace deployment protection.
async function verifyPeer({env,peer,token,request=fetch,clock=Date.now},mode){
  try{
    const p=policy(env,peer,mode);
    if(!p||typeof token!=='string'||token.length>8192||!jwt.test(token))return false;
    const [head,body,sig]=token.split('.');
    const h=parse(head,1024),c=parse(body,4096);
    if(h.alg!=='RS256'||typeof h.kid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(h.kid)||
      !['JWT','jwt'].includes(h.typ)||['jku','jwk','x5u','crit','b64'].some(k=>Object.hasOwn(h,k)))return false;
    const claimsValid=()=>{
      const now=Math.floor(clock()/1000);
      return Number.isSafeInteger(now)&&c.iss===issuer&&c.aud===audience&&
        c.sub==='owner:'+team+':project:'+p.name+':environment:production'&&
        c.owner===team&&c.owner_id===p.owner&&c.project===p.name&&c.project_id===p.project&&
        (mode!=='strict'||c.deployment_id===p.deployment)&&c.environment==='production'&&
        [c.iat,c.nbf,c.exp].every(Number.isSafeInteger)&&c.iat>0&&c.iat<=now&&c.nbf<=now&&c.exp>now&&
        c.exp>c.iat&&c.exp>c.nbf&&c.exp-c.iat<=7200;
    };
    if(!claimsValid())return false;
    const matches=(await readKeys(request)).filter(k=>k?.kid===h.kid);
    if(matches.length!==1)return false;
    const k=matches[0];
    if(k.kty!=='RSA'||(k.alg!==undefined&&k.alg!=='RS256')||(k.use!==undefined&&k.use!=='sig')||
      (k.key_ops!==undefined&&(!Array.isArray(k.key_ops)||!k.key_ops.includes('verify')))||Object.hasOwn(k,'d'))return false;
    const n=decode(k.n,512),e=decode(k.e,8);
    if(n.length<256||!e.length)return false;
    const key=createPublicKey({key:{kty:'RSA',n:k.n,e:k.e},format:'jwk'});
    const length=key.asymmetricKeyDetails?.modulusLength;
    if(key.asymmetricKeyType!=='rsa'||!length||length<2048||length>4096)return false;
    const signature=decode(sig,512);
    return signature.length===Math.ceil(length/8)&&verify('RSA-SHA256',Buffer.from(head+'.'+body,'ascii'),key,signature)&&claimsValid();
  }catch{return false;}
}
export function verifyQueryPeerOidc(options){return verifyPeer(options,'strict');}
// Deliberately separate, never call this from a credential transport route.
export function verifyQueryProbeOidc(options){return verifyPeer(options,'probe');}
// Project identity only: operational callers MUST additionally verify the per-release signature and DB grant.
export function verifyQueryReleaseOidc(options){return verifyPeer(options,'release');}
// Send the runtime identity both for Vercel's deployment protection and application verification.
// Do not copy cookies, arbitrary caller headers, or credentials.
export function queryOidcHeaders(token){
  if(typeof token!=='string'||token.length>8192||!jwt.test(token))return null;
  return {'Content-Type':'application/json','x-vercel-trusted-oidc-idp-token':token,'x-flip-gojus-oidc':token};
}
