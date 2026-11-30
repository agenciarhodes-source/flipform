// Regression for the actual static QA form and its response header.
// Local HTTP fixture only; no staging, real ticket, secret, customer data or worker calls.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {chromium} from '@playwright/test';

const source=readFileSync(new URL('../app/api/diagnostics/flip-browser/route.ts',import.meta.url),'utf8');
const form=source.match(/^const form='([^']*)';$/m)?.[1];
const getHandler=source.split('export async function GET',2)[1]?.split('async function readTicket',1)[0];
const policy=getHandler?.match(/'Referrer-Policy':'([^']+)'/)?.[1];
assert.ok(form&&policy,'expected static form and explicit policy');
assert.equal(policy,'same-origin');
const path='/api/diagnostics/flip-browser';
let seen;
let origin;
const server=createServer((req,res)=>{
  if(req.url!==path){res.writeHead(404).end();return;}
  if(req.method==='GET'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Referrer-Policy':policy,'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
    res.end(form);return;
  }
  if(req.method==='POST'){
    seen={origin:req.headers.origin,referer:req.headers.referer,contentType:req.headers['content-type']};
    req.resume();
    req.on('end',()=>res.writeHead(404,{'Content-Type':'application/json','Referrer-Policy':'no-referrer'}).end('{"error":"not_found"}'));
    return;
  }
  res.writeHead(405).end();
});
let browser;
try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const page=await context.newPage();
  await page.goto(origin+path);
  await page.getByLabel('Autorização temporária').fill('fixture-invalid-ticket');
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.url()===origin+path&&r.request().method()==='POST'),
    page.getByRole('button',{name:'Executar diagnóstico uma vez'}).click()
  ]);
  assert.equal(response.status(),404,'invalid fixture must never authorize execution');
  assert.equal(seen?.origin,origin,'same-origin POST must not send Origin: null');
  assert.equal(seen?.contentType,'application/x-www-form-urlencoded');
  assert.equal(seen?.referer,origin+path);
  await context.close();
  console.log('PASS: QA form submits with exact same-origin Origin; no worker invoked');
}finally{
  try{await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}
}
