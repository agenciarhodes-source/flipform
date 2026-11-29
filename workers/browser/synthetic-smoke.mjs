// Fixed, synthetic browser acceptance test. No live portal, secrets, files, or arbitrary inputs.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const mode=process.argv.slice(2);
if(mode.length!==1||!['--ci-fixture','--isolated-fixture'].includes(mode[0]))throw Error('synthetic mode required');
if(mode[0]==='--ci-fixture'&&process.env.CI!=='true')throw Error('CI fixture mode only');
const origin='https://flip-browser-fixture.invalid';
const loginUrl=origin+'/login';
const landingUrl=origin+'/pre-cadastro';
const loginHtml='<html lang="pt-BR"><body><form action="/pre-cadastro" method="post"><label>E-mail<input name="email" type="email"></label><label>Senha<input name="password" type="password"></label><button type="submit">Entrar</button></form></body></html>';
const landingHtml='<html lang="pt-BR"><body><h1>Pré-cadastro de Clientes</h1><button type="button">Pré-cadastrar cliente</button></body></html>';
let browser;
let loginSubmitted=false;
let blocked=0;
let context;
const started=Date.now();
try{
  // CI uses the existing runner configuration; isolated VM additionally requires Chromium sandbox.
  browser=await chromium.launch({headless:true,chromiumSandbox:mode[0]==='--isolated-fixture',timeout:15000,env:{PATH:process.env.PATH||'/usr/bin:/bin',HOME:process.env.HOME||'/tmp',LANG:'C.UTF-8'}});
  context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block',ignoreHTTPSErrors:false});
  if(typeof context.routeWebSocket==='function')await context.routeWebSocket('**/*',socket=>socket.close());
  await context.route('**/*',async route=>{
    const req=route.request();
    if(req.url()===loginUrl&&req.method()==='GET')return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:loginHtml});
    if(req.url()===landingUrl&&req.method()==='POST'){
      const form=new URLSearchParams(req.postData()||'');
      if(form.get('email')!=='fixture@example.invalid'||form.get('password')!=='synthetic-only'){
        return route.fulfill({status:403,body:'invalid fixture'});
      }
      loginSubmitted=true;
      return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:landingHtml});
    }
    blocked++;
    return route.abort('blockedbyclient');
  });
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(loginUrl,{waitUntil:'domcontentloaded',timeout:5000});
  await page.getByLabel('E-mail',{exact:true}).fill('fixture@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('synthetic-only');
  await Promise.all([page.waitForURL(landingUrl,{timeout:5000}),page.getByRole('button',{name:'Entrar',exact:true}).click()]);
  assert.equal(loginSubmitted,true);
  assert.equal(page.url(),landingUrl);
  assert.equal(await page.getByRole('heading',{name:'Pré-cadastro de Clientes',exact:true}).isVisible(),true);
  assert.equal(await page.getByRole('button',{name:'Pré-cadastrar cliente',exact:true}).isVisible(),true);
  assert.equal(await page.getByLabel('Senha',{exact:true}).count(),0);
  // Deliberate synthetic off-origin probe is intercepted, never sent to DNS or the network.
  const rejected=await page.evaluate(async()=>{try{await fetch('https://blocked-fixture.invalid/probe');return false;}catch{return true;}});
  assert.equal(rejected,true);
  assert.ok(blocked>=1);
  await context.close();
  context=null;
  await browser.close();
  browser=null;
  console.log(JSON.stringify({ok:true,synthetic:true,login:true,landing:true,externalRequestBlocked:true,sessionClosed:true,chromiumSandbox:mode[0]==='--isolated-fixture',elapsedMs:Date.now()-started}));
}catch{
  console.error(JSON.stringify({ok:false,synthetic:true,result:'browser_fixture_failed'}));
  process.exitCode=1;
}finally{
  if(context)await context.close().catch(()=>undefined);
  if(browser)await browser.close().catch(()=>undefined);
}
