import {createHmac,timingSafeEqual} from 'node:crypto';

const MAX_WINDOW_MS=600000;
export function validQaWindow(issuedAtMs,expiresAtMs,now=Date.now()){
  return Number.isSafeInteger(issuedAtMs)&&Number.isSafeInteger(expiresAtMs)&&
    Number.isSafeInteger(now)&&issuedAtMs>0&&issuedAtMs<=now&&expiresAtMs>now&&
    expiresAtMs-issuedAtMs<=MAX_WINDOW_MS;
}

export function validOperatorKey(key,workerToken){
  return typeof key==='string'&&/^[a-f0-9]{64}$/.test(key)&&key!==workerToken;
}

// Operator signs offline; neither the key nor the ticket belongs in the URL.
// Bind to the exact immutable FlipForm deployment so a previous build cannot use a new ticket.
export function parseQaTicket(ticket,key,hostname,now=Date.now()){
  if(typeof ticket!=='string'||ticket.length>160||!validOperatorKey(key,undefined)||
    !/^flipform-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(hostname))return null;
  const parts=/^v1\.([a-f0-9]{32})\.([0-9]{13})\.([0-9]{13})\.([a-f0-9]{64})$/.exec(ticket);
  if(!parts)return null;
  const [,runId,issued,expires,signature]=parts;
  const issuedAtMs=Number(issued),expiresAtMs=Number(expires);
  if(!validQaWindow(issuedAtMs,expiresAtMs,now))return null;
  const message=['flip-browser-qa:v1',hostname,runId,issued,expires].join('\n');
  const expected=createHmac('sha256',Buffer.from(key,'hex')).update(message,'utf8').digest();
  if(!timingSafeEqual(expected,Buffer.from(signature,'hex')))return null;
  return {runId,issuedAtMs,expiresAtMs};
}

export function qaConfig(env){
  const snapshot=env.FLIP_BROWSER_QA_SNAPSHOT_ID||'';
  const token=env.FLIP_BROWSER_QA_TOKEN||'';
  if(env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||!/^flip-browser-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(env.VERCEL_URL||'')||env.FLIP_BROWSER_QA_ENABLED!=='1'||env.GOJUS_LOGIN_TEST_ENABLED==='1'||env.GOJUS_LOGIN_CONFIG_ENABLED==='1'||!/^snap_[A-Za-z0-9]+$/.test(snapshot)||!/^[A-Za-z0-9_-]{32,256}$/.test(token))return null;
  return {snapshot,token};
}
export function authorized(config,header,body,now=Date.now()){
  if(!config||typeof header!=='string'||header.length>263||!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).sort().join(',')!=='expiresAtMs,issuedAtMs,runId'||
    typeof body.runId!=='string'||!/^[a-f0-9]{32}$/.test(body.runId)||
    !validQaWindow(body.issuedAtMs,body.expiresAtMs,now))return false;
  const a=Buffer.from(header),b=Buffer.from('Bearer '+config.token);
  return a.length===b.length&&timingSafeEqual(a,b);
}
export function acceptedResult(value){
  return value?.ok===true&&value.synthetic===true&&value.login===true&&value.landing===true&&value.externalRequestBlocked===true&&value.sessionClosed===true&&value.chromiumSandbox===true&&Number.isSafeInteger(value.elapsedMs)&&value.elapsedMs>=0&&value.elapsedMs<=30000;
}
