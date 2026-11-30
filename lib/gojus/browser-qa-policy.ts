import {validOperatorKey} from '@/workers/browser/qa-policy.mjs';

/** Static deployment guard only. Every execution also requires a fresh signed ticket. */
export function stagingBrowserQaAllowed(env:Record<string,string|undefined>,hostname:string){
  return env.FLIP_BROWSER_QA_ENABLED==='1'&&env.GOJUS_LOGIN_CONFIG_ENABLED!=='1'&&env.GOJUS_LOGIN_TEST_ENABLED!=='1'&&env.VERCEL==='1'&&env.VERCEL_ENV==='production'&&/^flipform-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(env.VERCEL_URL||'')&&hostname===env.VERCEL_URL&&validOperatorKey(env.FLIP_BROWSER_QA_OPERATOR_KEY,env.FLIP_BROWSER_QA_TOKEN)&&/^[A-Za-z0-9_-]{32,256}$/.test(env.FLIP_BROWSER_QA_TOKEN||'');
}
