// Fixed reviewed driver source, uploaded into a fresh, non-persistent VM.
const source="import {createRequire} from 'node:module';\nconst require=createRequire('/tmp/flip-browser-qa/package.json');\nconst {chromium}=require('@playwright/test');\nconst loginUrl='https://sistema.gojus.com.br/user/login';\nconst origin=new URL(loginUrl).origin;\nconst exact=v=>{try{const u=new URL(v);return u.href===v&&u.origin===origin&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}};\nlet browser,context,submitted=false,closed=false,result='unavailable',plain;\ntry{\n  const args=process.argv.slice(2);\n  if(args.length!==2||!args.every(exact)||args[0]===loginUrl)throw Error('Unavailable');\n  const [successUrl,postUrl]=args;\n  const chunks=[];let size=0;\n  for await(const chunk of process.stdin){size+=chunk.length;if(size>8192)throw Error('Unavailable');chunks.push(chunk);}\n  plain=Buffer.concat(chunks,size);for(const c of chunks)c.fill(0);\n  const login=JSON.parse(plain.toString('utf8'));plain.fill(0);\n  if(!login||Object.keys(login).sort().join(',')!=='email,password'||typeof login.email!=='string'||typeof login.password!=='string'||\n    !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(login.email)||login.email.length>254||!login.password||login.password.length>1024||/[\\u0000-\\u001f\\u007f]/.test(login.password))throw Error('Unavailable');\n  browser=await chromium.launch({headless:true,chromiumSandbox:true,timeout:10000,env:{PATH:process.env.PATH||'/usr/bin:/bin',HOME:process.env.HOME||'/tmp',LANG:'C.UTF-8'}});\n  context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block',ignoreHTTPSErrors:false});\n  if(typeof context.routeWebSocket!=='function')throw Error('Unavailable');\n  await context.routeWebSocket('**/*',socket=>socket.close());\n  let submitAllowed=false,postSeen=false;\n  await context.route('**/*',async route=>{\n    const request=route.request();\n    let u;try{u=new URL(request.url());}catch{return route.abort();}\n    if(u.origin!==origin||u.username||u.password)return route.abort();\n    if(['GET','HEAD'].includes(request.method()))return route.continue();\n    if(submitAllowed&&!postSeen&&request.method()==='POST'&&request.url()===postUrl){postSeen=true;return route.continue();}\n    return route.abort();\n  });\n  const page=await context.newPage();page.setDefaultTimeout(5000);\n  await page.goto(loginUrl,{waitUntil:'domcontentloaded',timeout:10000});\n  if(page.url()!==loginUrl)throw Error('Manual');\n  const email=page.getByLabel('E-mail',{exact:true}),password=page.getByLabel('Senha',{exact:true}),submit=page.getByRole('button',{name:'Entrar',exact:true});\n  if(await email.count()!==1||await password.count()!==1||await submit.count()!==1)throw Error('Manual');\n  // If the portal changes, requests an interactive challenge or has no reviewed form action, stop.\n  const action=await submit.evaluate(el=>{const f=el.form;return f&&f.method.toLowerCase()==='post'?f.action:null;});\n  if(action!==postUrl||page.url()!==loginUrl)throw Error('Manual');\n  await email.fill(login.email);await password.fill(login.password);login.email='';login.password='';\n  if(page.url()!==loginUrl)throw Error('Manual');\n  submitAllowed=true;submitted=true;\n  await submit.click();\n  await page.waitForURL(successUrl,{timeout:12000}).catch(()=>undefined);\n  const heading=page.getByText('Pré-cadastro de Clientes',{exact:true}),button=page.getByRole('button',{name:'Pré-cadastrar cliente',exact:true});\n  if(page.url()===successUrl)await button.waitFor({state:'visible',timeout:5000}).catch(()=>undefined);\n  result=postSeen&&page.url()===successUrl&&await heading.count()===1&&await heading.isVisible()&&await button.count()===1&&await button.isVisible()&&!(await password.count()>0&&await password.first().isVisible())?'login_ok':'manual_required';\n}catch(e){result=submitted||e?.message==='Manual'?'manual_required':'unavailable';}\nfinally{\n  plain?.fill(0);\n  try{if(context)await context.close();if(browser)await browser.close();closed=true;}catch{closed=false;}\n  // Constant result, never output DOM, credentials, cookies, stack or portal response.\n  process.stdout.write(JSON.stringify({result:closed?result:'unavailable',sessionClosed:closed}));\n}\n";

const origin='https://sistema.gojus.com.br';
const exact=v=>{try{const u=new URL(v);return u.href===v&&u.origin===origin&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}};
export const QUERY_VM_PREFIX='flip-browser-query-';
export const QUERY_VM_TIMEOUT_MS=60_000;
export function queryRuntimeConfig(env){
  const snapshot=env.GOJUS_QUERY_SNAPSHOT_ID||'',successUrl=env.GOJUS_QUERY_SUCCESS_URL||'',postUrl=env.GOJUS_QUERY_LOGIN_POST_URL||'';
  if(env.GOJUS_QUERY_EXTERNAL_LOGIN_ENABLED!=='1'||env.GOJUS_QUERY_EGRESS_VERIFIED!=='1'||
    !/^snap_[A-Za-z0-9]+$/.test(snapshot)||!exact(successUrl)||successUrl===origin+'/user/login'||!exact(postUrl))return null;
  return {snapshot,successUrl,postUrl};
}
export async function runQueryVm({config,runId,plain,createSandbox}){
  let sandbox,result='unavailable',vmStopped=false;
  if(!config||!Buffer.isBuffer(plain)||plain.length<1||plain.length>8192||typeof runId!=='string'||!/^[a-f0-9]{32}$/.test(runId))return {result,vmStopped};
  try{
    // This function may be called only AFTER the signed durable consume succeeded.
    // Its cost is bounded by the one-use envelope reservation and the hard lifetime.
    sandbox=await createSandbox({name:QUERY_VM_PREFIX+runId,source:{type:'snapshot',snapshotId:config.snapshot},region:'gru1',resources:{vcpus:1},timeout:QUERY_VM_TIMEOUT_MS,persistent:false,ports:[],networkPolicy:{allow:['sistema.gojus.com.br']}});
    await sandbox.writeFiles([{path:'query-login.mjs',content:Buffer.from(source,'utf8')}]);
    const cmd=await sandbox.runCommand({cmd:'node',args:['/vercel/sandbox/query-login.mjs',config.successUrl,config.postUrl],stdin:true,detached:true});
    if(typeof cmd.writeStdin!=='function'||typeof cmd.closeStdin!=='function'||typeof cmd.wait!=='function')throw Error('SDK unavailable');
    await cmd.writeStdin(plain);await cmd.closeStdin();
    plain.fill(0);
    const completed=await cmd.wait();
    if(completed.exitCode!==0)throw Error('VM unavailable');
    const output=await completed.stdout();
    if(typeof output!=='string'||output.length>256)throw Error('Invalid result');
    const v=JSON.parse(output);
    if(!v||Object.keys(v).sort().join(',')!=='result,sessionClosed'||v.sessionClosed!==true||!['login_ok','manual_required','unavailable'].includes(v.result))throw Error('Invalid result');
    result=v.result;
  }catch{/* no raw errors */}
  finally{plain.fill(0);if(sandbox){try{await sandbox.stop();vmStopped=true;}catch{}}}
  return {result:vmStopped?result:'unavailable',vmStopped};
}
export async function stopQueryVmPass(list,get){
  const items=await list({namePrefix:QUERY_VM_PREFIX,sortBy:'name',limit:50});
  let scanned=0,stopped=0,failed=0;
  for await(const item of items){
    if(++scanned>100||typeof item.name!=='string'||!/^flip-browser-query-[a-f0-9]{32}$/.test(item.name))throw Error('Invalid VM scan');
    if(['stopped','failed'].includes(item.status))continue;
    try{const vm=await get({name:item.name,resume:false});if(['stopped','failed'].includes(vm.status))continue;await vm.stop();stopped++;}catch{failed++;}
  }
  return {stopped,failed};
}
