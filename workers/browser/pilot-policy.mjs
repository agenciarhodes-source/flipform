import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

export const PILOT_TIMEOUT_MS=60_000;
export const PILOT_CLAIM_MS=20_000;
const purpose='gojus-login-pilot-fixture:v1';
export function pilotConfig(env){
  const snapshot=env.GOJUS_PILOT_SNAPSHOT_ID||'';
  const token=env.GOJUS_PILOT_WORKER_TOKEN||'';
  const key=env.GOJUS_PILOT_CLAIM_KEY||'';
  if(env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||!/^flip-browser-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(env.VERCEL_URL||'')||
     env.GOJUS_PILOT_FIXTURE_ENABLED!=='1'||env.FLIP_BROWSER_QA_ENABLED!=='0'||env.GOJUS_LOGIN_CONFIG_ENABLED!=='0'||env.GOJUS_LOGIN_TEST_ENABLED!=='0'||
     !/^snap_[A-Za-z0-9]+$/.test(snapshot)||!(/^[A-Za-z0-9_-]{32,256}$/).test(token)||!(/^[a-f0-9]{64}$/).test(key)||token===key)return null;
  return {snapshot,token,key};
}
function safeEqual(a,b){
  if(typeof a!=='string'||typeof b!=='string')return false;
  const x=Buffer.from(a),y=Buffer.from(b);
  return x.length===y.length&&timingSafeEqual(x,y);
}
export function signPilotClaim(claim,key){
  return createHmac('sha256',Buffer.from(key,'hex')).update([purpose,claim.runId,claim.issuedAtMs,claim.expiresAtMs].join('\n'),'utf8').digest('hex');
}
export function validPilotClaim(config,header,body,now=Date.now()){
  if(!config||typeof header!=='string'||header.length>263||!safeEqual(header,'Bearer '+config.token)||!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).sort().join(',')!=='expiresAtMs,issuedAtMs,runId,signature'||
    typeof body.runId!=='string'||!(/^[a-f0-9]{32}$/).test(body.runId)||typeof body.signature!=='string'||!(/^[a-f0-9]{64}$/).test(body.signature)||
    !Number.isSafeInteger(body.issuedAtMs)||!Number.isSafeInteger(body.expiresAtMs)||!Number.isSafeInteger(now)||body.issuedAtMs<=0||body.issuedAtMs>now||
    body.expiresAtMs<=now||body.expiresAtMs-body.issuedAtMs>PILOT_CLAIM_MS)return false;
  return safeEqual(body.signature,signPilotClaim(body,config.key));
}

/** Issuer is restricted to the immutable FlipForm staging deployment, never an alias. */
export function pilotIssuerConfig(env,hostname){
  const token=env.GOJUS_PILOT_WORKER_TOKEN||'';
  const key=env.GOJUS_PILOT_CLAIM_KEY||'';
  if(env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||
    !/^flipform-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(env.VERCEL_URL||'')||
    hostname!==env.VERCEL_URL||env.GOJUS_PILOT_FIXTURE_ENABLED!=='1'||env.FLIP_BROWSER_QA_ENABLED!=='0'||
    env.GOJUS_LOGIN_CONFIG_ENABLED!=='0'||env.GOJUS_LOGIN_TEST_ENABLED!=='0'||
    !/^[A-Za-z0-9_-]{32,256}$/.test(token)||!/^[a-f0-9]{64}$/.test(key)||token===key)return null;
  return {token,key};
}
export function issuePilotClaim(key,now=Date.now()){
  if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||!Number.isSafeInteger(now)||now<=0)throw Error('Invalid pilot configuration');
  const claim={runId:randomBytes(16).toString('hex'),issuedAtMs:now,expiresAtMs:now+PILOT_CLAIM_MS};
  return {...claim,signature:signPilotClaim(claim,key)};
}


// Emergency authorization is a different HMAC domain; it cannot start a VM.
// The stop endpoint remains available when the synthetic fixture flag is OFF.
export function pilotStopConfig(env,hostname,worker=false){
  const token=env.GOJUS_PILOT_WORKER_TOKEN||'';
  const key=env.GOJUS_PILOT_CLAIM_KEY||'';
  const pattern=worker?/^flip-browser-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/:/^flipform-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/;
  if(env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||!pattern.test(env.VERCEL_URL||'')||
    (!worker&&hostname!==env.VERCEL_URL)||env.FLIP_BROWSER_QA_ENABLED!=='0'||
    env.GOJUS_LOGIN_CONFIG_ENABLED!=='0'||env.GOJUS_LOGIN_TEST_ENABLED!=='0'||
    !/^[A-Za-z0-9_-]{32,256}$/.test(token)||!/^[a-f0-9]{64}$/.test(key)||token===key)return null;
  return {token,key};
}
function signStopClaim(claim,key){
  return createHmac('sha256',Buffer.from(key,'hex')).update(['gojus-pilot-stop:v1',claim.runId,claim.issuedAtMs,claim.expiresAtMs].join('\n'),'utf8').digest('hex');
}
export function issuePilotStopClaim(key,now=Date.now()){
  if(!/^[a-f0-9]{64}$/.test(key)||!Number.isSafeInteger(now)||now<=0)throw Error('Invalid stop configuration');
  const claim={runId:randomBytes(16).toString('hex'),issuedAtMs:now,expiresAtMs:now+PILOT_CLAIM_MS};
  return {...claim,signature:signStopClaim(claim,key)};
}
export function validPilotStopClaim(config,header,body,now=Date.now()){
  if(!config||typeof header!=='string'||header.length>263||!safeEqual(header,'Bearer '+config.token)||!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).sort().join(',')!=='expiresAtMs,issuedAtMs,runId,signature'||
    typeof body.runId!=='string'||!/^[a-f0-9]{32}$/.test(body.runId)||typeof body.signature!=='string'||!/^[a-f0-9]{64}$/.test(body.signature)||
    !Number.isSafeInteger(body.issuedAtMs)||!Number.isSafeInteger(body.expiresAtMs)||!Number.isSafeInteger(now)||body.issuedAtMs<=0||body.issuedAtMs>now||
    body.expiresAtMs<=now||body.expiresAtMs-body.issuedAtMs>PILOT_CLAIM_MS)return false;
  return safeEqual(body.signature,signStopClaim(body,config.key));
}
