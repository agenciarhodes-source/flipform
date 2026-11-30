import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {qaConfig,authorized,acceptedResult,parseQaTicket,parseQaTicketDetailed,validOperatorKey,validQaWindow} from '../workers/browser/qa-policy.mjs';
const now=1700000000000;
const env={VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flip-browser-staging-abc-agenciarhodes-2076s-projects.vercel.app',FLIP_BROWSER_QA_ENABLED:'1',FLIP_BROWSER_QA_SNAPSHOT_ID:'snap_abc',FLIP_BROWSER_QA_TOKEN:'t'.repeat(40)};
const key='a'.repeat(64);
const host='flipform-staging-abc-agenciarhodes-2076s-projects.vercel.app';
const runId='b'.repeat(32);
const claim={runId,issuedAtMs:now-1000,expiresAtMs:now+60000};
function sign({id=runId,issued=claim.issuedAtMs,expires=claim.expiresAtMs,hostname=host,secret=key}={}){
  const payload=['flip-browser-qa:v1',hostname,id,String(issued),String(expires)].join('\n');
  return ['v1',id,issued,expires,createHmac('sha256',Buffer.from(secret,'hex')).update(payload,'utf8').digest('hex')].join('.');
}
test('worker static config fails closed and does not depend on deployment-time expiry',()=>{
  assert.ok(qaConfig(env));
  for(const patch of [{VERCEL_URL:'flipform.vercel.app'},{VERCEL_ENV:'preview'},{FLIP_BROWSER_QA_ENABLED:'0'},{GOJUS_LOGIN_TEST_ENABLED:'1'},{GOJUS_LOGIN_CONFIG_ENABLED:'1'},{FLIP_BROWSER_QA_SNAPSHOT_ID:'arbitrary'},{FLIP_BROWSER_QA_TOKEN:''}])assert.equal(qaConfig({...env,...patch}),null);
});
test('worker requires exact claims, independent bearer and a current ten-minute window',()=>{
  const c=qaConfig(env),h='Bearer '+env.FLIP_BROWSER_QA_TOKEN;
  assert.equal(authorized(c,h,claim,now),true);
  for(const b of [{...claim,runId:'other'},{...claim,url:'https://example.com'},null,{runId},{...claim,issuedAtMs:now+1},{...claim,expiresAtMs:now},{...claim,expiresAtMs:claim.issuedAtMs+600001},{...claim,expiresAtMs:String(claim.expiresAtMs)}])assert.equal(authorized(c,h,b,now),false);
  assert.equal(authorized(c,'Bearer wrong',claim,now),false);
  assert.equal(authorized(null,h,claim,now),false);
  assert.equal(validQaWindow(now,now+600000,now),true);
  assert.equal(validQaWindow(now,now+600001,now),false);
});
test('offline ticket validates after build; rejects wrong key, changed host, tampering and invalid time',()=>{
  const ticket=sign();
  assert.deepEqual(parseQaTicket(ticket,key,host,now),claim);
  assert.equal(parseQaTicket(ticket,'c'.repeat(64),host,now),null);
  assert.equal(parseQaTicket(ticket,key,host.replace('-abc-','-def-'),now),null);
  assert.equal(parseQaTicket(ticket,key,'flipform-staging.vercel.app',now),null);
  assert.equal(parseQaTicket(ticket.replace(runId,'d'.repeat(32)),key,host,now),null);
  assert.equal(parseQaTicket(ticket+'.x',key,host,now),null);
  assert.equal(parseQaTicket(ticket,key,host,claim.expiresAtMs),null);
  assert.equal(parseQaTicket(sign({issued:now+1}),key,host,now),null);
  assert.equal(parseQaTicket(sign({issued:now-600000,expires:now+1}),key,host,now),null);
  assert.equal(validOperatorKey(key,key),false);
  assert.equal(validOperatorKey(undefined,env.FLIP_BROWSER_QA_TOKEN),false);
});
test('result requires all acceptance signals',()=>{
 const r={ok:true,synthetic:true,login:true,landing:true,externalRequestBlocked:true,sessionClosed:true,chromiumSandbox:true,elapsedMs:702};
 assert.equal(acceptedResult(r),true);
 assert.equal(acceptedResult({...r,chromiumSandbox:false}),false);
 assert.equal(acceptedResult({...r,elapsedMs:30001}),false);
});

test('internal rejection classifications never return input or credentials',()=>{
  for(const [ticket,secret,hostname,clock,reason] of [
    [null,key,host,now,'body'],
    ['fixture-invalid-ticket',key,host,now,'format'],
    [sign(),key,host,claim.expiresAtMs,'expired'],
    [sign({issued:now+1}),key,host,now,'future'],
    [sign({issued:now-600000,expires:now+1}),key,host,now,'window'],
    [sign(),'c'.repeat(64),host,now,'signature'],
    [sign(),key,host.replace('-abc-','-def-'),now,'signature'],
    [sign(),'bad',host,now,'config'],
  ]){
    assert.deepEqual(parseQaTicketDetailed(ticket,secret,hostname,clock),{claim:null,reason});
    assert.equal(parseQaTicket(ticket,secret,hostname,clock),null);
  }
  assert.deepEqual(parseQaTicketDetailed(sign(),key,host,now),{claim,reason:'accepted'});
});
