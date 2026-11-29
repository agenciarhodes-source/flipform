export function stagingBrowserQaAllowed(env:Record<string,string|undefined>,hostname:string,now=Date.now()){
  const expires=Number(env.FLIP_BROWSER_QA_EXPIRES_AT_MS||'');
  return env.FLIP_BROWSER_QA_ENABLED==='1'&&env.GOJUS_LOGIN_CONFIG_ENABLED!=='1'&&env.GOJUS_LOGIN_TEST_ENABLED!=='1'&&env.VERCEL==='1'&&env.VERCEL_ENV==='production'&&/^flipform-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(env.VERCEL_URL||'')&&hostname===env.VERCEL_URL&&/^[a-f0-9]{32}$/.test(env.FLIP_BROWSER_QA_RUN_ID||'')&&Number.isSafeInteger(expires)&&expires>now&&expires<=now+600000;
}
