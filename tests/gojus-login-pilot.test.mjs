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

import {generateKeyPairSync as envelopeKeyPair} from 'node:crypto';
import {createQueryRecipient,sealQueryEnvelope,QUERY_ENVELOPE_TTL_MS,QUERY_LOGIN_URL} from '../workers/browser/query-login-envelope.mjs';
const envelopeNow=1700000000000;
const envelopeScope={operation:'ai_query_login',runId:'1'.repeat(32),tenantId:'qa-tenant',actorId:'qa-operator',credentialId:'qa-slot',credentialVersion:'2'.repeat(64),issuedAtMs:envelopeNow,expiresAtMs:envelopeNow+QUERY_ENVELOPE_TTL_MS};
const envelopeLogin={email:'fixture@example.invalid',password:'synthetic-fixture-only'};
function envelopeSetup(scope=envelopeScope,clock=()=>envelopeNow){
  const signer=envelopeKeyPair('ed25519');
  const recipient=createQueryRecipient({scope,verificationKey:signer.publicKey,clock});
  const packet=sealQueryEnvelope({scope,recipientPublicKey:recipient.recipientPublicKey,signingKey:signer.privateKey,login:envelopeLogin,now:envelopeNow});
  return {signer,recipient,packet};
}
test('query envelope is operation-bound and only opens after durable admission, once',async()=>{
  const {recipient,packet}=envelopeSetup();
  assert.equal(QUERY_LOGIN_URL,'https://sistema.gojus.com.br/user/login');
  assert.equal(JSON.stringify(packet).includes(envelopeLogin.password),false);
  let consumed=false,calls=0,buffer;
  const consume=async binding=>{assert.equal(binding.scope.tenantId,envelopeScope.tenantId);assert.match(binding.packetFingerprint,/^[a-f0-9]{64}$/);assert.match(binding.recipientFingerprint,/^[a-f0-9]{64}$/);consumed=true;return true;};
  const handle=async plain=>{assert.equal(consumed,true);assert.deepEqual(JSON.parse(plain.toString()),envelopeLogin);buffer=plain;calls++;};
  const results=await Promise.all([recipient.openOnce(packet,consume,handle),recipient.openOnce(packet,consume,handle)]);
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(calls,1);assert.ok(buffer.every(b=>b===0));
  assert.equal(await recipient.openOnce(packet,consume,handle),false);
});
test('query envelope rejects forged signature, foreign recipient, scope/version and tampering before admission',async()=>{
  const {recipient,packet,signer}=envelopeSetup(),other=envelopeSetup();
  const forged=sealQueryEnvelope({scope:envelopeScope,recipientPublicKey:recipient.recipientPublicKey,signingKey:other.signer.privateKey,login:envelopeLogin,now:envelopeNow});
  const wrongVersion=sealQueryEnvelope({scope:{...envelopeScope,credentialVersion:'3'.repeat(64)},recipientPublicKey:recipient.recipientPublicKey,signingKey:signer.privateKey,login:envelopeLogin,now:envelopeNow});
  const wrongTenant=sealQueryEnvelope({scope:{...envelopeScope,tenantId:'another-qa'},recipientPublicKey:recipient.recipientPublicKey,signingKey:signer.privateKey,login:envelopeLogin,now:envelopeNow});
  let consumes=0,handles=0;
  const consume=async()=>{consumes++;return true;},handle=async()=>{handles++;};
  for(const bad of [other.packet,forged,wrongVersion,wrongTenant,{...packet,tag:other.packet.tag},{...packet,ciphertext:other.packet.ciphertext},{...packet,scope:{...packet.scope,actorId:'other'}},{...packet,password:'unexpected'}]){
    assert.equal(await recipient.openOnce(bad,consume,handle),false);
  }
  assert.equal(consumes,0);assert.equal(handles,0);
  assert.throws(()=>sealQueryEnvelope({scope:{...envelopeScope,operation:'write'},recipientPublicKey:recipient.recipientPublicKey,signingKey:signer.privateKey,login:envelopeLogin,now:envelopeNow}));
  assert.throws(()=>sealQueryEnvelope({scope:envelopeScope,recipientPublicKey:recipient.recipientPublicKey,signingKey:signer.privateKey,login:{...envelopeLogin,url:'https://evil.invalid'},now:envelopeNow}));
});
test('query recipient fails closed on revocation, failed persistence, expired ticket or handler error',async()=>{
  const handle=async()=>{throw Error('should not reach handler');};
  for(const consume of [async()=>false,async()=>{throw Error('db unavailable');},async()=>({ok:true})]){
    const {recipient,packet}=envelopeSetup();
    let handled=0;
    assert.equal(await recipient.openOnce(packet,consume,async()=>{handled++;}),false);
    assert.equal(handled,0);assert.equal(await recipient.openOnce(packet,async()=>true,handle),false);
  }
  let clock=envelopeNow;
  const {recipient,packet}=envelopeSetup(envelopeScope,()=>clock);
  let handled=0;
  assert.equal(await recipient.openOnce(packet,async()=>{clock+=QUERY_ENVELOPE_TTL_MS;return true;},async()=>{handled++;}),false);
  assert.equal(handled,0);
  const fail=envelopeSetup();
  let retained;
  assert.equal(await fail.recipient.openOnce(fail.packet,async()=>true,async p=>{retained=p;throw Error('synthetic failure');}),false);
  assert.ok(retained.every(b=>b===0));assert.equal(await fail.recipient.openOnce(fail.packet,async()=>true,handle),false);
});


import {createQueryWorkerChallenge,registerQueryWorker,verifyQueryWorkerRegistration} from '../workers/browser/query-worker-identity.mjs';
test('query worker identity authenticates both parties and binds generated recipient to exact scope and hosts',()=>{
  const issuer=envelopeKeyPair('ed25519'),worker=envelopeKeyPair('ed25519'),foreign=envelopeKeyPair('ed25519');
  const issuerHost='flipform-fixture-agenciarhodes-2076s-projects.vercel.app',workerHost='flip-browser-fixture-agenciarhodes-2076s-projects.vercel.app';
  const scope=envelopeScope;
  const request=createQueryWorkerChallenge({scope,issuerHost,workerHost,signingKey:issuer.privateKey,now:envelopeNow});
  const workerArgs={request,issuerHost,workerHost,issuerKey:issuer.publicKey,workerSigningKey:worker.privateKey,clock:()=>envelopeNow};
  const {recipient,registration}=registerQueryWorker(workerArgs);
  const args={registration,scope,issuerHost,workerHost,issuerKey:issuer.publicKey,workerPublicKey:worker.publicKey.export({format:'der',type:'spki'}).toString('base64url'),now:envelopeNow};
  assert.equal(verifyQueryWorkerRegistration(args),recipient.recipientPublicKey);
  const other=registerQueryWorker({...workerArgs,workerSigningKey:foreign.privateKey});
  for(const patch of [{registration:other.registration},{registration:{...registration,recipientPublicKey:other.recipient.recipientPublicKey}},{registration:{...registration,issuerSignature:'x'.repeat(86)}},{scope:{...scope,actorId:'other'}},{scope:{...scope,runId:'a'.repeat(32)}},{workerHost:workerHost.replace('fixture','other')},{now:envelopeNow+QUERY_ENVELOPE_TTL_MS},{workerPublicKey:issuer.publicKey.export({format:'der',type:'spki'}).toString('base64url')}])assert.equal(verifyQueryWorkerRegistration({...args,...patch}),null);
  assert.throws(()=>registerQueryWorker({...workerArgs,issuerKey:foreign.publicKey}));
  assert.throws(()=>registerQueryWorker({...workerArgs,workerSigningKey:issuer.privateKey}));
  assert.throws(()=>registerQueryWorker({...workerArgs,request:{...request,challenge:{...request.challenge,nonce:'c'.repeat(32)}}}));
  assert.throws(()=>createQueryWorkerChallenge({scope,issuerHost:'flipform-staging-test-agenciarhodes-2076s-projects.vercel.app',workerHost,signingKey:issuer.privateKey,now:envelopeNow}));
});


import {signQueryConsume,verifyQueryConsume,signQueryConsumedReceipt,verifyQueryConsumedReceipt,openRegisteredQueryOnce} from '../workers/browser/query-worker-identity.mjs';
import {queryEnvelopeBinding} from '../workers/browser/query-login-envelope.mjs';
test('signed query consumption rejects unsigned, forged, cross-run and expired receipts',async()=>{
  const issuer=envelopeKeyPair('ed25519'),worker=envelopeKeyPair('ed25519'),foreign=envelopeKeyPair('ed25519');
  const issuerHost='flipform-fixture-agenciarhodes-2076s-projects.vercel.app',workerHost='flip-browser-fixture-agenciarhodes-2076s-projects.vercel.app';
  const scope=envelopeScope,clock=()=>envelopeNow;
  function setup(){
    const registered=registerQueryWorker({request:createQueryWorkerChallenge({scope,issuerHost,workerHost,signingKey:issuer.privateKey,now:clock()}),issuerHost,workerHost,issuerKey:issuer.publicKey,workerSigningKey:worker.privateKey,clock});
    const packet=sealQueryEnvelope({scope,recipientPublicKey:registered.recipient.recipientPublicKey,signingKey:issuer.privateKey,login:envelopeLogin,now:clock()});
    return {registered,packet,registration:registered.registration,binding:queryEnvelopeBinding(packet,clock())};
  }
  const x=setup(),y=setup();
  const claim=signQueryConsume({registration:x.registration,binding:x.binding,workerSigningKey:worker.privateKey,now:clock()});
  const args={registration:x.registration,claim,scope,issuerHost,workerHost,issuerKey:issuer.publicKey,workerPublicKey:worker.publicKey.export({format:'der',type:'spki'}).toString('base64url'),now:clock()};
  assert.equal(verifyQueryConsume(args),true);
  assert.equal(verifyQueryConsume({...args,registration:y.registration}),false);
  assert.equal(verifyQueryConsume({...args,claim:{...claim,binding:{...claim.binding,packetFingerprint:'a'.repeat(64)}}}),false);
  const forged=signQueryConsume({registration:x.registration,binding:x.binding,workerSigningKey:foreign.privateKey,now:clock()});
  assert.equal(verifyQueryConsume({...args,claim:forged}),false);
  const receipt=signQueryConsumedReceipt({registration:x.registration,claim,signingKey:issuer.privateKey,now:clock()});
  const receiptArgs={registration:x.registration,claim,receipt,issuerKey:issuer.publicKey,now:clock()};
  assert.equal(verifyQueryConsumedReceipt(receiptArgs),true);
  for(const patch of [{receipt:true},{receipt:{...receipt,ok:true}},{receipt:signQueryConsumedReceipt({registration:x.registration,claim,signingKey:foreign.privateKey,now:clock()})},{claim:forged},{now:envelopeNow+QUERY_ENVELOPE_TTL_MS}])assert.equal(verifyQueryConsumedReceipt({...receiptArgs,...patch}),false);
  let handled=0;
  const handle=async plain=>{assert.deepEqual(JSON.parse(plain.toString()),envelopeLogin);handled++;};
  const options={issuerKey:issuer.publicKey,workerSigningKey:worker.privateKey,handle,clock};
  for(const requestConsume of [async()=>true,async()=>receipt,async()=>{throw Error('unavailable');}]){
    const z=setup();
    assert.equal(await openRegisteredQueryOnce({...options,registered:z.registered,packet:z.packet,requestConsume}),false);
  }
  assert.equal(handled,0);
  assert.equal(await openRegisteredQueryOnce({...options,registered:x.registered,packet:x.packet,requestConsume:async(registration,c)=>signQueryConsumedReceipt({registration,claim:c,signingKey:issuer.privateKey,now:clock()})}),true);
  assert.equal(handled,1);
  assert.equal(await openRegisteredQueryOnce({...options,registered:x.registered,packet:x.packet,requestConsume:async()=>receipt}),false);
});


import {sign as signOidc} from 'node:crypto';
import {verifyQueryPeerOidc,verifyQueryProbeOidc,verifyQueryReleaseOidc,queryOidcHeaders,QUERY_OIDC_JWKS_URL} from '../workers/browser/query-peer-oidc.mjs';
test('query OIDC verifies RSA signature and exact team, production project and deployment',async()=>{
  const now=1700000000000,sec=now/1000,clock=()=>now;
  const team='agenciarhodes-2076s-projects';
  const rsa=envelopeKeyPair('rsa',{modulusLength:2048}),foreign=envelopeKeyPair('rsa',{modulusLength:2048});
  const jwk={...rsa.publicKey.export({format:'jwk'}),kid:'fixture-key',alg:'RS256',use:'sig'};
  const env={VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-fixture-agenciarhodes-2076s-projects.vercel.app',GOJUS_QUERY_OIDC_ENABLED:'1',GOJUS_TRANSPORT_FIXTURE_ENABLED:'0',GOJUS_PILOT_FIXTURE_ENABLED:'0',FLIP_BROWSER_QA_ENABLED:'0',GOJUS_LOGIN_TEST_ENABLED:'0',GOJUS_LOGIN_CONFIG_ENABLED:'0',GOJUS_QUERY_OIDC_TEAM_ID:'team_fixture123',GOJUS_QUERY_OIDC_WORKER_PROJECT_ID:'prj_worker1234',GOJUS_QUERY_OIDC_WORKER_DEPLOYMENT_ID:'dpl_worker1234',GOJUS_QUERY_OIDC_ISSUER_PROJECT_ID:'prj_issuer1234',GOJUS_QUERY_OIDC_ISSUER_DEPLOYMENT_ID:'dpl_issuer1234'};
  const claims={iss:'https://oidc.vercel.com/'+team,aud:'https://vercel.com/'+team,sub:'owner:'+team+':project:flip-browser:environment:production',owner:team,owner_id:env.GOJUS_QUERY_OIDC_TEAM_ID,project:'flip-browser',project_id:env.GOJUS_QUERY_OIDC_WORKER_PROJECT_ID,deployment_id:env.GOJUS_QUERY_OIDC_WORKER_DEPLOYMENT_ID,environment:'production',iat:sec-30,nbf:sec-30,exp:sec+1800};
  const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  function token(patch={},header={},key=rsa.privateKey){
    const bytes=encode({alg:'RS256',typ:'JWT',kid:jwk.kid,...header})+'.'+encode({...claims,...patch});
    return bytes+'.'+signOidc('RSA-SHA256',Buffer.from(bytes),key).toString('base64url');
  }
  let calls=0;
  function response(keys=[jwk],url=QUERY_OIDC_JWKS_URL){
    const r=new Response(JSON.stringify({keys}),{headers:{'content-type':'application/json'}});
    Object.defineProperty(r,'url',{value:url});
    return r;
  }
  const request=async(url,opts)=>{calls++;assert.equal(url,QUERY_OIDC_JWKS_URL);assert.equal(opts.redirect,'error');assert.equal(opts.method,'GET');return response();};
  const args={env,peer:'worker',token:token(),request,clock};
  assert.equal(await verifyQueryPeerOidc(args),true);
  assert.equal(calls,1);
  for(const patch of [{iss:'https://oidc.vercel.com'},{aud:'https://other.invalid'},{owner_id:'team_other123'},{project:'flip-browser-staging'},{project_id:'prj_other1234'},{deployment_id:'dpl_other1234'},{sub:'other'},{environment:'preview'},{exp:sec},{nbf:sec+1},{iat:sec+1},{exp:sec+8000}]){
    assert.equal(await verifyQueryPeerOidc({...args,token:token(patch)}),false);
  }
  assert.equal(calls,1);
  assert.equal(await verifyQueryPeerOidc({...args,token:token({},{alg:'none'})}),false);
  assert.equal(await verifyQueryPeerOidc({...args,token:token({},{jku:'https://other.invalid'})}),false);
  assert.equal(await verifyQueryPeerOidc({...args,token:token({},{},foreign.privateKey)}),false);
  assert.equal(await verifyQueryPeerOidc({...args,request:async()=>response([jwk,jwk])}),false);
  assert.equal(await verifyQueryPeerOidc({...args,request:async()=>response([jwk],'https://other.invalid')}),false);
  assert.equal(await verifyQueryPeerOidc({...args,request:async()=>{throw Error('JWKS unavailable')}}),false);
  for(const patch of [{GOJUS_QUERY_OIDC_ENABLED:'0'},{VERCEL_ENV:'preview'},{VERCEL_URL:'flipform-staging-fixture-agenciarhodes-2076s-projects.vercel.app'},{GOJUS_TRANSPORT_FIXTURE_ENABLED:'1'},{GOJUS_QUERY_OIDC_WORKER_DEPLOYMENT_ID:undefined}])assert.equal(await verifyQueryPeerOidc({...args,env:{...env,...patch}}),false);
  const issuerToken=token({project:'flipform',project_id:env.GOJUS_QUERY_OIDC_ISSUER_PROJECT_ID,deployment_id:env.GOJUS_QUERY_OIDC_ISSUER_DEPLOYMENT_ID,sub:'owner:'+team+':project:flipform:environment:production'});
  assert.equal(await verifyQueryPeerOidc({...args,peer:'issuer',env:{...env,VERCEL_URL:'flip-browser-fixture-agenciarhodes-2076s-projects.vercel.app'},token:issuerToken}),true);
  assert.equal(await verifyQueryPeerOidc({...args,token:issuerToken}),false);
  const headers=queryOidcHeaders(args.token);
  assert.equal(headers['x-flip-gojus-oidc'],args.token);
  assert.equal(headers['x-vercel-trusted-oidc-idp-token'],args.token);
  assert.equal(queryOidcHeaders('invalid'),null);
  const probeEnv={...env,GOJUS_QUERY_OIDC_PROBE_ENABLED:'1',GOJUS_QUERY_LOGIN_ADMISSION_ENABLED:'0',GOJUS_QUERY_VAULT_TRANSPORT_ENABLED:'0',GOJUS_QUERY_WORKER_IDENTITY_ENABLED:'0',GOJUS_QUERY_ORCHESTRATION_ENABLED:'0',GOJUS_QUERY_PROBE_ISSUER_HOST:env.VERCEL_URL,GOJUS_QUERY_PROBE_WORKER_HOST:'flip-browser-fixture-agenciarhodes-2076s-projects.vercel.app',GOJUS_QUERY_OIDC_PROBE_TENANT_ID:'12345678-1234-1234-1234-123456789abc'};
  const documentedToken=token({deployment_id:undefined});
  assert.equal(await verifyQueryPeerOidc({...args,env:probeEnv,token:documentedToken}),false);
  assert.equal(await verifyQueryProbeOidc({...args,env:probeEnv,token:documentedToken}),true);
  assert.equal(await verifyQueryReleaseOidc({...args,env:probeEnv,token:documentedToken}),false);
  assert.equal(await verifyQueryReleaseOidc({...args,env:{...probeEnv,GOJUS_QUERY_OIDC_PROBE_ENABLED:'0',GOJUS_QUERY_RELEASE_KEYS_VERIFIED:'1'},token:documentedToken}),true);
  assert.equal(await verifyQueryProbeOidc({...args,env:{...probeEnv,GOJUS_QUERY_VAULT_TRANSPORT_ENABLED:'1'},token:documentedToken}),false);
  const config=queryProbeConfig({...probeEnv,GOJUS_QUERY_PROBE_ISSUER_HOST:undefined},'issuer',probeEnv.VERCEL_URL);
  const issuerEnv={...probeEnv,GOJUS_QUERY_PROBE_ISSUER_HOST:undefined};
  assert.deepEqual(queryProbeUiConfig(issuerEnv,'app.flipform.com.br'),config);
  assert.equal(queryProbeUiConfig(issuerEnv,'app.flipform.com.br.example.org'),null);
  assert.equal(queryProbeConfig(issuerEnv,'issuer','app.flipform.com.br'),null);
  assert.equal(queryProbeUiConfig({...issuerEnv,VERCEL_ENV:'preview'},'app.flipform.com.br'),null);
  assert.ok(config);
  const packet=newQueryProbe(config,now);
  const workerEnv={...probeEnv,VERCEL_URL:config.worker,GOJUS_QUERY_PROBE_ISSUER_HOST:undefined,GOJUS_QUERY_PROBE_WORKER_HOST:undefined};
  const ownToken=token({project:'flipform',project_id:env.GOJUS_QUERY_OIDC_ISSUER_PROJECT_ID,deployment_id:undefined,sub:'owner:'+team+':project:flipform:environment:production'});
  let callbacks=0;
  const workerRequest=async(url,opts)=>{
    if(url===QUERY_OIDC_JWKS_URL)return response();
    assert.equal(url,'https://'+config.issuer+QUERY_PROBE_CALLBACK);
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers['x-flip-gojus-oidc'],documentedToken);
    assert.deepEqual(JSON.parse(opts.body),packet);
    callbacks++;
    const r=new Response(null,{status:204});Object.defineProperty(r,'url',{value:url});return r;
  };
  const out=await queryProbeOutbound({config,packet,runtimeToken:ownToken,clock,request:async(url,opts)=>{
    assert.equal(url,'https://'+config.worker+QUERY_PROBE_PATH);
    const result=await queryProbeWorker({env:workerEnv,hostname:config.worker,peerToken:opts.headers['x-flip-gojus-oidc'],runtimeToken:documentedToken,packet:JSON.parse(opts.body),request:workerRequest,clock});
    const r=new Response(JSON.stringify(result),{headers:{'content-type':'application/json; charset=utf-8'}});Object.defineProperty(r,'url',{value:url});return r;
  }});
  assert.equal(out,true);assert.equal(callbacks,1);
  assert.equal(await queryProbeWorker({env:workerEnv,hostname:config.worker,peerToken:documentedToken,runtimeToken:documentedToken,packet,request:workerRequest,clock}),null);
  assert.equal(await queryProbeWorker({env:workerEnv,hostname:config.worker,peerToken:ownToken,runtimeToken:documentedToken,packet:{...packet,password:'invalid'},request:workerRequest,clock}),null);
  assert.equal(callbacks,1);
  assert.equal(await queryProbeWorker({env:workerEnv,hostname:config.worker,peerToken:ownToken,runtimeToken:documentedToken,packet:{...packet,issuer:'https://other.invalid'},request:workerRequest,clock}),null);
  assert.equal(callbacks,1);
});


import {queryProbeConfig,queryProbeUiConfig,newQueryProbe,queryProbeOutbound,queryProbeWorker,QUERY_PROBE_PATH,QUERY_PROBE_CALLBACK} from '../workers/browser/query-oidc-probe.mjs';


import {queryRuntimeConfig,runQueryVm,stopQueryVmPass,queryLoginRequestDecision} from '../workers/browser/query-pilot-runtime.mjs';
import {queryRuntimePerimeter,dispatchQueryRun,handleQueryRun} from '../workers/browser/query-pilot-http.mjs';
test('operational query VM has a hard timeout, restricted network, stdin-only credential delivery and mandatory stop',async()=>{
  const env={GOJUS_QUERY_EXTERNAL_LOGIN_ENABLED:'1',GOJUS_QUERY_EGRESS_VERIFIED:'1',GOJUS_QUERY_SNAPSHOT_ID:'snap_fixture',GOJUS_QUERY_SUCCESS_URL:'https://sistema.gojus.com.br/comercial/precadastro',GOJUS_QUERY_LOGIN_POST_URL:'https://api-gojus.obsis.com.br/prd/auth/v1/authentication/token/'};
  const config=queryRuntimeConfig(env);
  assert.ok(config);
  assert.equal(queryRuntimeConfig({...env,GOJUS_QUERY_LOGIN_POST_URL:'https://sistema.gojus.com.br/user/login'}),null);
  assert.equal(queryRuntimeConfig({...env,GOJUS_QUERY_EGRESS_VERIFIED:'0'}),null);
  assert.equal(queryRuntimeConfig({...env,GOJUS_QUERY_SUCCESS_URL:'https://other.invalid/'}),null);
  const plain=Buffer.from(JSON.stringify(envelopeLogin));let stopped=0,seen=0;
  const createSandbox=async opts=>{
    assert.equal(opts.timeout,60000);assert.equal(opts.persistent,false);assert.deepEqual(opts.ports,[]);
    assert.deepEqual(opts.networkPolicy,{allow:['sistema.gojus.com.br','api-gojus.obsis.com.br']});assert.equal(opts.name,'flip-browser-query-'+envelopeScope.runId);
    return {writeFiles:async files=>{assert.equal(files.length,1);assert.equal(files[0].path,'query-login.mjs');assert.ok(!files[0].content.includes(Buffer.from(envelopeLogin.password)));},runCommand:async cmd=>{
      assert.equal(cmd.stdin,true);assert.equal(cmd.detached,true);assert.ok(!JSON.stringify(cmd).includes(envelopeLogin.password));
      return {writeStdin:async b=>{assert.deepEqual(JSON.parse(b.toString()),envelopeLogin);seen++;},closeStdin:async()=>{},wait:async()=>({exitCode:0,stdout:async()=>JSON.stringify({result:'login_ok',sessionClosed:true})})};
    },stop:async()=>{stopped++;}};
  };
  assert.deepEqual(await runQueryVm({config,runId:envelopeScope.runId,plain,createSandbox}),{result:'login_ok',vmStopped:true});
  assert.equal(stopped,1);assert.equal(seen,1);assert.ok(plain.every(v=>v===0));
  assert.deepEqual(await runQueryVm({config,runId:envelopeScope.runId,plain:Buffer.from('fixture'),createSandbox:async()=>({writeFiles:async()=>{throw Error('test');},stop:async()=>{stopped++;}})}),{result:'unavailable',vmStopped:true});
  assert.equal(stopped,2);
  assert.deepEqual(await runQueryVm({config,runId:envelopeScope.runId,plain:Buffer.from('fixture'),createSandbox:async()=>({writeFiles:async()=>{throw Error('test');},stop:async()=>{throw Error('test');}})}),{result:'unavailable',vmStopped:false});
  const names=['flip-browser-query-'+envelopeScope.runId];
  const stop=await stopQueryVmPass(async opts=>{assert.equal(opts.namePrefix,'flip-browser-query-');return names.map(name=>({name,status:'running'}));},async opts=>{assert.equal(opts.resume,false);return {status:'running',stop:async()=>{stopped++;}};});
  assert.deepEqual(stop,{stopped:1,failed:0});
  await assert.rejects(stopQueryVmPass(async()=>[{name:'flip-browser-pilot-'+envelopeScope.runId,status:'running'}],async()=>{throw Error('must not call');}));
});
test('operational transport refuses disabled flags and staging without network or sandbox contact',async()=>{
  const env={VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-fixture-agenciarhodes-2076s-projects.vercel.app'};
  assert.equal(queryRuntimePerimeter(env,'issuer',env.VERCEL_URL),false);
  const enabled={...env,GOJUS_QUERY_LOGIN_ADMISSION_ENABLED:'1',GOJUS_QUERY_VAULT_TRANSPORT_ENABLED:'1',GOJUS_QUERY_WORKER_IDENTITY_ENABLED:'1',GOJUS_QUERY_ORCHESTRATION_ENABLED:'1',GOJUS_QUERY_OIDC_ENABLED:'1',GOJUS_QUERY_RELEASE_KEYS_VERIFIED:'1',GOJUS_QUERY_EXTERNAL_LOGIN_ENABLED:'1',GOJUS_QUERY_EGRESS_VERIFIED:'1',GOJUS_QUERY_OIDC_PROBE_ENABLED:'0',GOJUS_TRANSPORT_FIXTURE_ENABLED:'0',GOJUS_PILOT_FIXTURE_ENABLED:'0',FLIP_BROWSER_QA_ENABLED:'0',GOJUS_LOGIN_TEST_ENABLED:'0',GOJUS_LOGIN_CONFIG_ENABLED:'0'};
  assert.equal(queryRuntimePerimeter(enabled,'issuer',enabled.VERCEL_URL),true);
  assert.equal(queryRuntimePerimeter({...enabled,GOJUS_QUERY_RELEASE_KEYS_VERIFIED:'0'},'issuer',enabled.VERCEL_URL),false);
  assert.equal(queryRuntimePerimeter({...enabled,GOJUS_QUERY_EXTERNAL_LOGIN_ENABLED:'0'},'issuer',enabled.VERCEL_URL),false);
  assert.equal(queryRuntimePerimeter({...enabled,GOJUS_QUERY_EXTERNAL_LOGIN_ENABLED:'0'},'issuer',enabled.VERCEL_URL,true),true);
  const mustNot=async()=>{assert.fail('must not call');};
  assert.equal(await dispatchQueryRun({env,prepared:{},request:mustNot}),null);
  assert.equal(await dispatchQueryRun({env:{...enabled,GOJUS_QUERY_WORKER_HOST:'flip-browser-fixture-agenciarhodes-2076s-projects.vercel.app',VERCEL_OIDC_TOKEN:'build.token.fixture'},prepared:{},request:mustNot}),null);
  assert.equal(await handleQueryRun({env:{...env,VERCEL_URL:'flip-browser-staging-fixture-agenciarhodes-2076s-projects.vercel.app'},hostname:'flip-browser-staging-fixture-agenciarhodes-2076s-projects.vercel.app',peerToken:'invalid',body:{},createSandbox:mustNot,request:mustNot}),null);
});

test('SPA login permits only the observed token POST once and bounded session bootstrap',()=>{
  const token='https://api-gojus.obsis.com.br/prd/auth/v1/authentication/token/';
  const decide=(url,method,submitAllowed=false,postSeen=false,redirected=false)=>queryLoginRequestDecision({url,method,submitAllowed,postSeen,redirected});
  assert.equal(decide(token,'POST'),'deny');
  assert.equal(decide(token,'OPTIONS'),'read');
  assert.equal(decide(token,'POST',true),'token');
  assert.equal(decide(token,'POST',true,true),'deny');
  assert.equal(decide(token,'POST',true,false,true),'deny');
  assert.equal(decide(token+'?extra=1','POST',true),'deny');
  assert.equal(decide('https://sistema.gojus.com.br/user/login?unexpected=1','GET',true),'deny');
  assert.equal(decide('https://api-gojus.obsis.com.br/prd/auth/v1/authentication/userdata/?cd_empresa=123','GET',true,true),'read');
  assert.equal(decide('https://api-gojus.obsis.com.br/prd/base/v1/versao-front/','GET',true,true),'read');
  for(const method of ['POST','PUT','PATCH','DELETE','GET','OPTIONS']){
    assert.equal(decide('https://api-gojus.obsis.com.br/prd/comercial/v1/precadastro/',method,true,true),'deny');
    assert.equal(decide('https://other.invalid/',method,true,true),'deny');
  }
});

import {gojusStatusIntent,gojusAgentQueryAllowed,interpretGoJusCaseRead} from '../lib/gojus/agent-query-policy.mjs';
test('GoJus agent intent and explicit tenant/channel/agent gate',()=>{
  assert.equal(gojusStatusIntent('Como está o meu processo?'),true);
  assert.equal(gojusStatusIntent('Qual o status do meu benefício?'),true);
  assert.equal(gojusStatusIntent('Quero consultar o processo de outra pessoa'),false);
  assert.equal(gojusStatusIntent('Olá, quero contratar vocês'),false);
  const scope={tenantId:'qa-tenant',agentId:'qa-camila',conversationId:'qa-conversation',messageId:'qa-message',channel:'whatsapp'};
  const env={VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-fixture-agenciarhodes-2076s-projects.vercel.app',GOJUS_AGENT_QUERY_REQUESTS_ENABLED:'1',GOJUS_AGENT_QUERY_TENANT_ID:'qa-tenant',GOJUS_QUERY_CAMILA_AGENT_ID:'qa-camila',GOJUS_QUERY_HELENA_AGENT_ID:'qa-helena'};
  assert.equal(gojusAgentQueryAllowed(env,scope),true);
  assert.equal(gojusAgentQueryAllowed({...env,GOJUS_AGENT_QUERY_REQUESTS_ENABLED:'0'},scope),false);
  assert.equal(gojusAgentQueryAllowed(env,{...scope,tenantId:'other-tenant'}),false);
  assert.equal(gojusAgentQueryAllowed(env,{...scope,channel:'instagram'}),false);
  assert.equal(gojusAgentQueryAllowed(env,{...scope,channel:'instagram',agentId:'qa-helena'}),true);
});
test('GoJus query outcome is exact, complete, case bound and minimized',()=>{
  const scope={cpf:'00000000000',clientId:'QA-C-1',caseId:'QA-P-1'};
  const row={...scope,status:'fixture_reviewed',privateNotes:'never return this'};
  const statuses=['fixture_reviewed'];
  const read=matches=>interpretGoJusCaseRead(scope,{complete:true,matches},statuses);
  assert.deepEqual(read([row]),{state:'verified',status:'fixture_reviewed'});
  assert.deepEqual(read([]),{state:'not_found'});
  for(const rows of [[row,row],[{...row,cpf:'11111111111'}],[{...row,caseId:'QA-P-2'}],[{...row,status:'unmapped'}]])assert.deepEqual(read(rows),{state:'manual_required'});
  assert.deepEqual(interpretGoJusCaseRead(scope,{complete:false,matches:[row]},statuses),{state:'manual_required'});
});
