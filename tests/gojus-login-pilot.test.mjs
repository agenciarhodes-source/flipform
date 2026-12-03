import test from 'node:test';
import assert from 'node:assert/strict';
import {pilotConfig,signPilotClaim,validPilotClaim,PILOT_TIMEOUT_MS,pilotIssuerConfig,issuePilotClaim,pilotStopConfig,issuePilotStopClaim,validPilotStopClaim} from '../workers/browser/pilot-policy.mjs';

const env={VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flip-browser-staging-test-agenciarhodes-2076s-projects.vercel.app',GOJUS_PILOT_FIXTURE_ENABLED:'1',FLIP_BROWSER_QA_ENABLED:'0',GOJUS_LOGIN_CONFIG_ENABLED:'0',GOJUS_LOGIN_TEST_ENABLED:'0',GOJUS_PILOT_SNAPSHOT_ID:'snap_fixture',GOJUS_PILOT_WORKER_TOKEN:'t'.repeat(40),GOJUS_PILOT_CLAIM_KEY:'a'.repeat(64)};
const now=1700000000000;
const claim={runId:'b'.repeat(32),issuedAtMs:now-1000,expiresAtMs:now+1000};
const signed={...claim,signature:signPilotClaim(claim,env.GOJUS_PILOT_CLAIM_KEY)};
const auth='Bearer '+env.GOJUS_PILOT_WORKER_TOKEN;

test('pilot requires isolated staging, explicit OFF gates and independent secrets',()=>{
 assert.ok(pilotConfig(env));
 for(const patch of [{VERCEL_ENV:'preview'},{VERCEL_URL:'flip-browser.vercel.app'},{GOJUS_PILOT_FIXTURE_ENABLED:'0'},{FLIP_BROWSER_QA_ENABLED:'1'},{GOJUS_LOGIN_CONFIG_ENABLED:'1'},{GOJUS_LOGIN_TEST_ENABLED:'1'},{GOJUS_LOGIN_TEST_ENABLED:undefined},{GOJUS_PILOT_SNAPSHOT_ID:'bad'},{GOJUS_PILOT_CLAIM_KEY:''},{GOJUS_PILOT_WORKER_TOKEN:env.GOJUS_PILOT_CLAIM_KEY}]){
   assert.equal(pilotConfig({...env,...patch}),null);
 }
 assert.equal(PILOT_TIMEOUT_MS,60000);
});
test('pilot rejects forged, expired, future, oversize or credential-bearing claims',()=>{
 const cfg=pilotConfig(env);
 assert.equal(validPilotClaim(cfg,auth,signed,now),true);
 assert.equal(validPilotClaim(cfg,'Bearer bad',signed,now),false);
 for(const patch of [{signature:'c'.repeat(64)},{expiresAtMs:now},{issuedAtMs:now+1},{expiresAtMs:now+30000},{runId:'c'.repeat(32)},{email:'fixture@example.invalid'},{password:'synthetic'},{url:'https://example.invalid'},{command:'node'}]){
   assert.equal(validPilotClaim(cfg,auth,{...signed,...patch},now),false);
 }
 const tooLong={...claim,expiresAtMs:now+30000};
 assert.equal(validPilotClaim(cfg,auth,{...tooLong,signature:signPilotClaim(tooLong,env.GOJUS_PILOT_CLAIM_KEY)},now),false);
});

test('issuer is restricted to exact staging hostname and OFF real-login flags',()=>{
 const hostname='flipform-staging-test-agenciarhodes-2076s-projects.vercel.app';
 const issuerEnv={...env,VERCEL_URL:hostname};
 const config=pilotIssuerConfig(issuerEnv,hostname);
 assert.ok(config);
 for(const patch of [{VERCEL_ENV:'preview'},{VERCEL_URL:'flipform.vercel.app'},{GOJUS_PILOT_FIXTURE_ENABLED:'0'},{FLIP_BROWSER_QA_ENABLED:'1'},{GOJUS_LOGIN_CONFIG_ENABLED:'1'},{GOJUS_LOGIN_TEST_ENABLED:undefined},{GOJUS_PILOT_CLAIM_KEY:''}]){
   assert.equal(pilotIssuerConfig({...issuerEnv,...patch},hostname),null);
 }
 assert.equal(pilotIssuerConfig(issuerEnv,'flipform-staging.vercel.app'),null);
 const a=issuePilotClaim(config.key,now),b=issuePilotClaim(config.key,now);
 assert.notEqual(a.runId,b.runId);
 assert.equal(a.expiresAtMs-a.issuedAtMs,20000);
 assert.equal(validPilotClaim(pilotConfig(env),auth,a,now),true);
 assert.equal(validPilotClaim(pilotConfig(env),auth,a,now+20000),false);
 assert.throws(()=>issuePilotClaim('',now));
});

test('emergency stop claims are separate from execution and work with fixture OFF',()=>{
 const stopEnv={...env,GOJUS_PILOT_FIXTURE_ENABLED:'0'};
 const cfg=pilotStopConfig(stopEnv,undefined,true);
 assert.ok(cfg);
 const stop=issuePilotStopClaim(cfg.key,now);
 assert.equal(validPilotStopClaim(cfg,auth,stop,now),true);
 assert.equal(validPilotClaim(pilotConfig(env),auth,stop,now),false);
 assert.equal(validPilotStopClaim(cfg,auth,signed,now),false);
 assert.equal(validPilotStopClaim(cfg,auth,stop,now+20000),false);
 assert.equal(validPilotStopClaim(cfg,auth,{...stop,command:'anything'},now),false);
 assert.equal(pilotStopConfig({...stopEnv,GOJUS_LOGIN_TEST_ENABLED:'1'},undefined,true),null);
 assert.equal(pilotStopConfig({...stopEnv,VERCEL_ENV:'preview'},undefined,true),null);
});

import {stopPilotPass} from '../workers/browser/pilot-stop.mjs';

test('stop pass ignores terminal pilot VMs and stops active VMs without resuming',async()=>{
 const active='flip-browser-pilot-'+'1'.repeat(32),done='flip-browser-pilot-'+'2'.repeat(32);
 const calls=[];
 const list=async opts=>{assert.equal(opts.namePrefix,'flip-browser-pilot-');return [{name:done,status:'stopped'},{name:active,status:'running'}];};
 const get=async opts=>{calls.push(opts);return {status:'running',stop:async()=>calls.push('stop')};};
 assert.deepEqual(await stopPilotPass(list,get),{stopped:1,failed:0});
 assert.deepEqual(calls,[{name:active,resume:false},'stop']);
});
test('stop pass rejects unrelated VM names and reports SDK failures',async()=>{
 const active='flip-browser-pilot-'+'1'.repeat(32);
 await assert.rejects(()=>stopPilotPass(async()=>[{name:'unrelated',status:'running'}],async()=>assert.fail()),/Unexpected name/);
 assert.deepEqual(await stopPilotPass(async()=>[{name:active,status:'running'}],async()=>{throw Error('SDK unavailable');}),{stopped:0,failed:1});
});

import {emptyPilotPost} from '../workers/browser/pilot-request.mjs';

test('an empty POST can have a null body or an empty stream',async()=>{
  const url='https://fixture.invalid/api';
  assert.equal(await emptyPilotPost(new Request(url,{method:'POST'})),true);
  assert.equal(await emptyPilotPost(new Request(url,{method:'POST',body:new ReadableStream({start(c){c.close();}}),duplex:'half',headers:{'content-length':'0'}})),true);
  assert.equal(await emptyPilotPost(new Request(url,{method:'POST',body:''})),true);
});
test('reject payloads, conflicting lengths, transfer encodings and consumed bodies',async()=>{
  const url='https://fixture.invalid/api';
  assert.equal(await emptyPilotPost(new Request(url)),false);
  for(const init of [{body:'{}'},{body:'x',headers:{'content-length':'0'}},{headers:{'content-length':'1'}},{headers:{'content-length':'00'}},{headers:{'transfer-encoding':'chunked'}}]){
    assert.equal(await emptyPilotPost(new Request(url,{method:'POST',...init})),false);
  }
  const consumed=new Request(url,{method:'POST',body:''});await consumed.text();
  assert.equal(await emptyPilotPost(consumed),false);
});
test('stalled request stream fails closed within the deadline',async()=>{
  const request=new Request('https://fixture.invalid/api',{method:'POST',body:new ReadableStream({}),duplex:'half'});
  assert.equal(await emptyPilotPost(request,20),false);
});

import {transportConfig,transportBearer,issueTransportFixture,validTransportPacket,verifyTransportFixture,makeConsumeClaim,validConsumeClaim,makeTransportReceipt,validTransportReceipt,TRANSPORT_TTL_MS} from '../workers/browser/transport-fixture-policy.mjs';
const fixtureIssuer='flipform-staging-test-agenciarhodes-2076s-projects.vercel.app';
const fixtureEnv={...env,VERCEL_URL:fixtureIssuer,GOJUS_TRANSPORT_FIXTURE_ENABLED:'1',GOJUS_PILOT_FIXTURE_ENABLED:'0'};
test('synthetic credential transport is disabled by default and restricted to isolated staging',()=>{
  const issuer=transportConfig(fixtureEnv,fixtureIssuer);
  const receiver=transportConfig({...fixtureEnv,VERCEL_URL:env.VERCEL_URL},undefined,true);
  assert.ok(issuer&&receiver);
  for(const patch of [{GOJUS_TRANSPORT_FIXTURE_ENABLED:'0'},{GOJUS_TRANSPORT_FIXTURE_ENABLED:undefined},{GOJUS_PILOT_FIXTURE_ENABLED:'1'},{GOJUS_LOGIN_TEST_ENABLED:'1'},{GOJUS_LOGIN_CONFIG_ENABLED:'1'},{FLIP_BROWSER_QA_ENABLED:'1'},{VERCEL_ENV:'preview'},{VERCEL_URL:'flipform-test-agenciarhodes-2076s-projects.vercel.app'}])assert.equal(transportConfig({...fixtureEnv,...patch},fixtureIssuer),null);
  assert.equal(transportConfig(fixtureEnv,'flipform-staging.vercel.app'),null);
  assert.equal(transportBearer(receiver,'Bearer '+receiver.token),true);
  assert.equal(transportBearer(receiver,'Bearer '+'é'.repeat(receiver.token.length)),false);
});
test('encrypted fixture binds immutable issuer, expiry, purpose, ciphertext, and receipt',()=>{
  const issuer=transportConfig(fixtureEnv,fixtureIssuer);
  const receiver=transportConfig({...fixtureEnv,VERCEL_URL:env.VERCEL_URL},undefined,true);
  const p=issueTransportFixture(issuer,now),q=issueTransportFixture(issuer,now);
  assert.notEqual(p.runId,q.runId);
  assert.equal(p.expiresAtMs-p.issuedAtMs,TRANSPORT_TTL_MS);
  assert.equal(JSON.stringify(p).includes('synthetic-'),false);
  assert.equal(verifyTransportFixture(receiver,p,now),true);
  assert.equal(verifyTransportFixture(receiver,p,now+TRANSPORT_TTL_MS),false);
  for(const patch of [{issuer:'https://evil.invalid'},{runId:q.runId},{ciphertext:q.ciphertext},{tag:q.tag},{iv:q.iv},{signature:q.signature},{password:'not allowed'},{issuedAtMs:now+1}])assert.equal(validTransportPacket(receiver,{...p,...patch},now),false);
  const claim=makeConsumeClaim(receiver,p,now);
  assert.equal(validConsumeClaim(issuer,claim,now),true);
  assert.equal(validConsumeClaim(issuer,p,now),false);
  assert.equal(validConsumeClaim(issuer,{...claim,packetSignature:q.signature},now),false);
  assert.equal(validConsumeClaim(issuer,claim,now+TRANSPORT_TTL_MS),false);
  assert.equal(validConsumeClaim({...issuer,host:fixtureIssuer.replace('-test-','-other-')},claim,now),false);
  const receipt=makeTransportReceipt(receiver,p);
  assert.equal(validTransportReceipt(issuer,p,receipt),true);
  assert.equal(validTransportReceipt(issuer,q,receipt),false);
  assert.equal(validTransportReceipt(issuer,p,{...receipt,externalLogin:true}),false);
});
