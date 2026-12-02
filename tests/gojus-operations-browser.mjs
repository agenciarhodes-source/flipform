// CI-only browser acceptance fixture. No live URL, real CPF, credential,
// customer file or external request. Process screens are invented for the fixture.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chromium} from '@playwright/test';
import {createGoJusOperations} from '../workers/browser/gojus-operations.mjs';
if(process.env.CI!=='true')throw Error('CI synthetic fixture only');
const url='https://gojus-operations-fixture.invalid/portal';
const cpf='00000000000';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function fixturePdf(){
  const parts=['%PDF-1.4\n'];
  const offsets=[0];
  const bodies=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>'];
  for(let i=0;i<bodies.length;i++){offsets.push(Buffer.byteLength(parts.join('')));parts.push((i+1)+' 0 obj\n'+bodies[i]+'\nendobj\n');}
  const xref=Buffer.byteLength(parts.join(''));
  parts.push('xref\n0 4\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return Buffer.from(parts.join(''));
}
const pdf=fixturePdf();
const registration={name:'Pessoa fictícia QA',cpf,phone:'',whatsapp:'',caseSummary:'Relato fictício QA',isMinor:false,benefit:'Benefício fictício',state:'PI',city:'Cidade fictícia',pdfName:'fixture.pdf',pdfSha256:sha(pdf)};
const html=`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><body>
<h1>GoJus — portal fictício QA</h1>
<section><h2>Consulta fictícia de cliente</h2><label>CPF da consulta<input id="searchCpf"></label><button id="searchClient">Consultar cliente QA</button><output id="clientResult"></output></section>
<section><h2>Pré-cadastro de Clientes</h2><button id="openRegistration">Pré-cadastrar cliente</button>
<form id="registration" hidden>
<label>Nome do cliente<input id="name" required></label><label>CPF do cliente<input id="cpf" required></label>
<label>Senha do INSS<input id="inss" type="password"></label>
<label>Telefone<input id="phone"></label><label>WhatsApp<input id="whatsapp"></label>
<label>Relato do caso<textarea id="caseSummary" required></textarea></label><label>Menor de idade<input id="isMinor" type="checkbox"></label>
<label for="benefit">Benefício</label><select id="benefit" required><option value=""></option><option>Benefício fictício</option></select>
<label for="state">Estado</label><select id="state" required><option value=""></option><option>PI</option></select>
<label for="city">Cidade</label><select id="city" required><option value=""></option><option>Cidade fictícia</option></select>
<label>Escolher<input id="pdf" type="file" accept="application/pdf" required></label><button>Salvar</button>
</form><output id="registrationReceipt"></output></section>
<section><h2>Lançamento interno fictício de processo</h2>
<button id="openProcess">Novo processo QA</button><form id="process" hidden>
<label>Cliente QA<input id="clientId" required></label><label>CPF do processo QA<input id="processCpf" required></label>
<label>Chave do caso QA<input id="caseKey" required></label><label>Resumo do processo QA<textarea id="summary" required></textarea></label>
<button>Registrar processo QA</button></form><output id="processReceipt"></output>
<label>Cliente da consulta QA<input id="statusClient"></label><label>Caso da consulta QA<input id="statusCase"></label><button id="searchProcess">Consultar processo QA</button><output id="processResult"></output></section>
<script>
const by=id=>document.getElementById(id),v=id=>by(id).value;
const clients=[],cases=[];
const out=(id,data)=>{by(id).textContent=JSON.stringify(data);};
by('searchClient').onclick=()=>{by('registration').hidden=true;by('process').hidden=true;out('clientResult',{complete:true,matches:clients.filter(c=>c.cpf===v('searchCpf'))});};
by('searchProcess').onclick=()=>{by('registration').hidden=true;by('process').hidden=true;out('processResult',{complete:true,matches:cases.filter(c=>c.clientId===v('statusClient')&&c.caseKey===v('statusCase'))});};
by('openRegistration').onclick=()=>{by('registration').reset();by('registration').hidden=false;by('registrationReceipt').textContent='';};
by('openProcess').onclick=()=>{by('process').reset();by('process').hidden=false;by('processReceipt').textContent='';};
by('registration').onsubmit=e=>{e.preventDefault();const file=by('pdf').files[0];
if(v('cpf')!=='00000000000'||v('inss')||!file||file.name!=='fixture.pdf'||file.type!=='application/pdf'||clients.some(c=>c.cpf===v('cpf'))){out('registrationReceipt',{confirmed:false});return;}
const clientId='QA-C-'+(clients.length+1);clients.push({cpf:v('cpf'),clientId});out('registrationReceipt',{confirmed:true,clientId});by('registration').hidden=true;};
by('process').onsubmit=e=>{e.preventDefault();if(!clients.some(c=>c.clientId===v('clientId')&&c.cpf===v('processCpf'))||cases.some(c=>c.clientId===v('clientId')&&c.caseKey===v('caseKey'))){out('processReceipt',{confirmed:false});return;}
const processId='QA-P-'+(cases.length+1);cases.push({clientId:v('clientId'),caseKey:v('caseKey'),processId,status:'fixture_registered'});out('processReceipt',{confirmed:true,processId});by('process').hidden=true;};
</script></body></html>`;
let browser,context;
try{
  browser=await chromium.launch({headless:true,timeout:15000,env:{PATH:process.env.PATH||'/usr/bin:/bin',HOME:process.env.HOME||'/tmp',LANG:'C.UTF-8'}});
  context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block'});
  if(typeof context.routeWebSocket!=='function')throw Error('WebSocket interception required');
  await context.routeWebSocket('**/*',ws=>ws.close());
  await context.route('**/*',route=>route.request().url()===url&&route.request().method()==='GET'?route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:html}):route.abort('blockedbyclient'));
  const page=await context.newPage();page.setDefaultTimeout(5000);
  await page.goto(url,{waitUntil:'domcontentloaded'});
  const guard=()=>assert.equal(page.url(),url);
  const label=name=>page.getByLabel(name,{exact:true});
  const button=name=>page.getByRole('button',{name,exact:true});
  const read=async id=>JSON.parse(await page.locator('#'+id).textContent());
  const fill=async(name,value)=>label(name).fill(value);
  const driver={mode:'synthetic',
    lookupClient:async value=>{guard();await fill('CPF da consulta',value);await button('Consultar cliente QA').click();return read('clientResult');},
    lookupProcess:async(clientId,caseKey)=>{guard();await fill('Cliente da consulta QA',clientId);await fill('Caso da consulta QA',caseKey);await button('Consultar processo QA').click();return read('processResult');},
    prepare:async(kind,p)=>{guard();if(kind==='registration'){
      await button('Pré-cadastrar cliente').click();
      await fill('Nome do cliente',p.name);await fill('CPF do cliente',p.cpf);await fill('Telefone',p.phone);await fill('WhatsApp',p.whatsapp);await fill('Relato do caso',p.caseSummary);
      await label('Menor de idade').setChecked(p.isMinor);
      for(const name of ['Benefício','Estado','Cidade'])assert.equal(await label(name).count(),1,'Unique fixture select label: '+name);
      await label('Benefício').selectOption({label:p.benefit});await label('Estado').selectOption({label:p.state});await label('Cidade').selectOption({label:p.city});
      await label('Escolher').setInputFiles({name:p.pdfName,mimeType:'application/pdf',buffer:pdf});
    }else if(kind==='process'){
      await button('Novo processo QA').click();await fill('Cliente QA',p.clientId);await fill('CPF do processo QA',p.cpf);await fill('Chave do caso QA',p.caseKey);await fill('Resumo do processo QA',p.summary);
    }else throw Error('Unknown fixture operation');},
    inspectPrepared:async kind=>{
      guard();
      const value=name=>label(name).inputValue();
      if(kind==='process')return {clientId:await value('Cliente QA'),cpf:await value('CPF do processo QA'),caseKey:await value('Chave do caso QA'),summary:await value('Resumo do processo QA')};
      assert.equal(await value('Senha do INSS'),'');
      const file=await label('Escolher').evaluate(async input=>{const f=input.files[0];if(input.files.length!==1||!f||f.size>4096||f.type!=='application/pdf')throw Error('Invalid fixture PDF');return {name:f.name,bytes:Array.from(new Uint8Array(await f.arrayBuffer()))};});
      return {name:await value('Nome do cliente'),cpf:await value('CPF do cliente'),phone:await value('Telefone'),whatsapp:await value('WhatsApp'),caseSummary:await value('Relato do caso'),isMinor:await label('Menor de idade').isChecked(),benefit:await value('Benefício'),state:await value('Estado'),city:await value('Cidade'),pdfName:file.name,pdfSha256:sha(Buffer.from(file.bytes))};
    },
    submit:async kind=>{guard();if(kind==='registration'){await button('Salvar').click();return read('registrationReceipt');}if(kind==='process'){await button('Registrar processo QA').click();return read('processReceipt');}throw Error('Unknown operation');}
  };
  const runner=createGoJusOperations(driver);
  const approve=r=>({reviewId:r.reviewId,fingerprint:r.fingerprint,confirmed:true});
  assert.equal((await runner.lookupClient(cpf)).state,'not_found');
  const review=await runner.prepareRegistration(registration);
  assert.equal(review.state,'review_required');
  assert.equal((await runner.confirmRegistration(null)).state,'approval_required');
  assert.equal((await runner.confirmRegistration(approve(review))).state,'registered');
  assert.equal((await runner.prepareRegistration(registration)).state,'already_exists');
  const processReview=await runner.prepareProcess({cpf,clientId:'QA-C-1',caseKey:'QA-CASE-1',summary:'Processo interno fictício QA'});
  assert.equal(processReview.state,'review_required');
  assert.equal((await runner.confirmProcess(approve(processReview))).state,'process_registered');
  assert.deepEqual(await runner.lookupProcess('QA-C-1','QA-CASE-1'),{state:'found',processId:'QA-P-1',status:'fixture_registered'});
  assert.equal((await runner.prepareProcess({cpf,clientId:'QA-C-1',caseKey:'QA-CASE-1',summary:'Processo interno fictício QA'})).state,'already_exists');
  assert.equal(await page.evaluate(async()=>{try{await fetch('https://blocked-fixture.invalid/probe');return false;}catch{return true;}}),true);
  console.log('GoJus synthetic operations: lookup, review, PDF, registration, process, status, duplicate and network-block checks passed');
}finally{if(context)await context.close();if(browser)await browser.close();}
