import test from 'node:test';
import assert from 'node:assert/strict';
import { createPartnerReadClient, previewCaseBatch, PartnerReadError, type ReadTransport } from '../lib/cessao-credit/partner-read-client';
import { CESSAO_API_BASE } from '../lib/cessao-credit/partner-read-contract';

const key = 'fjc_' + 'a'.repeat(12) + '_' + 'b'.repeat(64);
function item(id:string, updated='2026-12-02T12:00:00-03:00') {
  return { id, import_sheet_id:'sheet-a', revision:1, updated_at:updated,
    source_data:{base_cents:345000,offers:[{cents:241500}]},
    selected_offer:1,offer_accepted:null,payout_completed:false,payout_before_assignment:null };
}
const envelope = (page:number,total:number,itens:unknown[]) => ({dados:{pagina:page,limite:100,total,itens}});

test('fixed GET endpoints and bounded request budget, no network in fixtures', async () => {
  const calls: Parameters<ReadTransport>[0][] = [];
  const client = createPartnerReadClient({key,budget:3,transport:async req=>{
    calls.push(req);return {status:200,body:{dados:[]}};
  }});
  await client.me();await client.sheets();await client.situations();
  assert.deepEqual(calls.map(c=>c.url),['/me','/abas','/situacoes'].map(p=>CESSAO_API_BASE+p));
  assert.ok(calls.every(c=>c.method==='GET' && c.headers['X-API-Key']===key && c.redirect==='error'));
  await assert.rejects(client.me(), /RUN_BUDGET_EXHAUSTED/);
  assert.equal(calls.length,3);
});
test('pagination preview validates all cases and proposes cursor without persistence',async()=>{
  const first=Array.from({length:100},(_,i)=>item('case-'+i));
  let calls=0;
  const client=createPartnerReadClient({key,budget:4,transport:async req=>{
    const url=new URL(req.url);calls++;
    assert.equal(url.searchParams.get('aba'),'sheet-a');
    assert.equal(url.searchParams.get('alterado_desde'),'2026-12-01T12:00:00-03:00');
    const page=Number(url.searchParams.get('pagina'));
    return {status:200,body:page===1?envelope(1,101,first):envelope(2,101,[item('last','2026-12-03T12:00:00-03:00')])};
  }});
  const batch=await previewCaseBatch(client,{sheetId:'sheet-a',changedSince:'2026-12-01T12:00:00-03:00',maxPages:2});
  assert.equal(calls,2);assert.equal(batch.total,101);assert.equal(batch.candidateCheckpoint,'2026-12-03T12:00:00-03:00');
});
test('reject unstable or incomplete pages, do not advance checkpoint', async()=>{
  const client=createPartnerReadClient({key,budget:2,transport:async()=>({status:200,body:envelope(1,2,[item('one')])})});
  await assert.rejects(previewCaseBatch(client,{sheetId:'sheet-a',maxPages:2}), /INCOMPLETE_BATCH/);
});
test('HTTP errors are sanitized and never silently retry or interpret 404 as deletion',async()=>{
  for(const [status,code] of [[401,'INVALID_CREDENTIAL'],[403,'INSUFFICIENT_SCOPE'],[404,'NOT_FOUND_OR_NOT_AUTHORIZED'],[429,'RATE_LIMITED'],[503,'UPSTREAM_UNAVAILABLE'],[302,'UNEXPECTED_STATUS']] as const){
    let count=0;
    const client=createPartnerReadClient({key,budget:2,transport:async()=>{count++;return {status,body:{secret:key},retryAfter:'60'};}});
    await assert.rejects(client.me(),(e:unknown)=>e instanceof PartnerReadError && e.code===code && (status!==429||e.retryAfterSeconds===60) && !e.message.includes(key));
    assert.equal(count,1);
  }
});
