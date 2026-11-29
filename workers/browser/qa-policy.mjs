import {timingSafeEqual} from 'node:crypto';
export function qaConfig(env,now=Date.now()){
  const id=env.FLIP_BROWSER_QA_RUN_ID||'';
  const expires=Number(env.FLIP_BROWSER_QA_EXPIRES_AT_MS||'');
  const snapshot=env.FLIP_BROWSER_QA_SNAPSHOT_ID||'';
  const token=env.FLIP_BROWSER_QA_TOKEN||'';
  if(env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||!/^flip-browser-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(env.VERCEL_URL||'')||env.FLIP_BROWSER_QA_ENABLED!=='1'||env.GOJUS_LOGIN_TEST_ENABLED==='1'||env.GOJUS_LOGIN_CONFIG_ENABLED==='1'||!/^[a-f0-9]{32}$/.test(id)||!Number.isSafeInteger(expires)||expires<=now||expires>now+600000||!/^snap_[A-Za-z0-9]+$/.test(snapshot)||!/^[A-Za-z0-9_-]{32,256}$/.test(token))return null;
  return {id,expires,snapshot,token};
}
export function authorized(config,header,body){
  if(!config||typeof header!=='string'||header.length>263||!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).join(',')!=='runId'||body.runId!==config.id)return false;
  const a=Buffer.from(header),b=Buffer.from('Bearer '+config.token);
  return a.length===b.length&&timingSafeEqual(a,b);
}
export function acceptedResult(value){
  return value?.ok===true&&value.synthetic===true&&value.login===true&&value.landing===true&&value.externalRequestBlocked===true&&value.sessionClosed===true&&value.chromiumSandbox===true&&Number.isSafeInteger(value.elapsedMs)&&value.elapsedMs>=0&&value.elapsedMs<=30000;
}
