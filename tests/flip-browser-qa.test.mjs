import test from 'node:test';
import assert from 'node:assert/strict';
import {qaConfig,authorized,acceptedResult} from '../workers/browser/qa-policy.mjs';
const now=1700000000000;
const env={VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flip-browser-staging-abc-agenciarhodes-2076s-projects.vercel.app',FLIP_BROWSER_QA_ENABLED:'1',FLIP_BROWSER_QA_RUN_ID:'a'.repeat(32),FLIP_BROWSER_QA_EXPIRES_AT_MS:String(now+60000),FLIP_BROWSER_QA_SNAPSHOT_ID:'snap_abc',FLIP_BROWSER_QA_TOKEN:'t'.repeat(40)};
test('worker fails closed for production, preview, expired or live login enabled',()=>{
  assert.ok(qaConfig(env,now));
  for(const patch of [{VERCEL_URL:'flipform.vercel.app'},{VERCEL_ENV:'preview'},{FLIP_BROWSER_QA_ENABLED:'0'},{GOJUS_LOGIN_TEST_ENABLED:'1'},{GOJUS_LOGIN_CONFIG_ENABLED:'1'},{FLIP_BROWSER_QA_EXPIRES_AT_MS:String(now)},{FLIP_BROWSER_QA_EXPIRES_AT_MS:String(now+600001)},{FLIP_BROWSER_QA_SNAPSHOT_ID:'arbitrary'}])assert.equal(qaConfig({...env,...patch},now),null);
});
test('only fixed run ID and independent bearer accepted',()=>{
 const c=qaConfig(env,now),h='Bearer '+env.FLIP_BROWSER_QA_TOKEN;
 assert.equal(authorized(c,h,{runId:c.id}),true);
 for(const b of [{runId:'other'},{runId:c.id,url:'https://example.com'},null])assert.equal(authorized(c,h,b),false);
 assert.equal(authorized(c,'Bearer wrong',{runId:c.id}),false);
});
test('result requires all acceptance signals',()=>{
 const r={ok:true,synthetic:true,login:true,landing:true,externalRequestBlocked:true,sessionClosed:true,chromiumSandbox:true,elapsedMs:702};
 assert.equal(acceptedResult(r),true);
 assert.equal(acceptedResult({...r,chromiumSandbox:false}),false);
 assert.equal(acceptedResult({...r,elapsedMs:30001}),false);
});
