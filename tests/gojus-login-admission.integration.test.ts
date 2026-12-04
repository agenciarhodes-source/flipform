import test from 'node:test';
import assert from 'node:assert/strict';
import {PrismaClient} from '@prisma/client';
import {GOJUS_ADMISSION_GATE,gojusAdmissionKeys,gojusAdmissionOpen,admitGoJusLogin,closeGoJusAdmission} from '../lib/gojus/login-admission';

function disposableOnly(){
  if(process.env.CI!=='true')throw Error('CI only');
  for(const name of ['DATABASE_URL','DIRECT_URL']){
    const u=new URL(process.env[name]||'');
    if(!['postgresql:','postgres:'].includes(u.protocol)||u.hostname!=='127.0.0.1'||u.port!=='5432'||u.pathname!=='/flipform_ci'||u.username!=='postgres')throw Error('Disposable PostgreSQL only');
  }
}
test('GoJus admission: default denial, global concurrency, tenant quota, revocation and rollback',
  {skip:process.env.CI!=='true'},async()=>{
    disposableOnly();
    const a=new PrismaClient(),b=new PrismaClient();
    const ka=gojusAdmissionKeys('gojus-ci-a'),kb=gojusAdmissionKeys('gojus-ci-b');
    const keys=[...new Set([GOJUS_ADMISSION_GATE,...Object.values(ka),...Object.values(kb)])];
    const clean=()=>a.rateLimitBucket.deleteMany({where:{keyHash:{in:keys}}});
    const arm=()=>a.rateLimitBucket.upsert({where:{keyHash:GOJUS_ADMISSION_GATE},create:{keyHash:GOJUS_ADMISSION_GATE,count:1,resetAt:new Date(Date.now()+600_000)},update:{count:1,resetAt:new Date(Date.now()+600_000)}});
    const expireCooldown=()=>a.rateLimitBucket.updateMany({where:{keyHash:{in:[ka.globalCooldown,ka.tenantCooldown,kb.tenantCooldown]}},data:{resetAt:new Date(0)}});
    try{
      await clean();
      assert.equal(await gojusAdmissionOpen(a),false);
      assert.equal(await admitGoJusLogin('gojus-ci-a',a),false);
      await arm();
      assert.equal(await gojusAdmissionOpen(a),true);
      const concurrent=await Promise.all([admitGoJusLogin('gojus-ci-a',a),admitGoJusLogin('gojus-ci-b',b)]);
      assert.equal(concurrent.filter(Boolean).length,1);
      assert.equal((await a.rateLimitBucket.findUniqueOrThrow({where:{keyHash:ka.globalQuota}})).count,1);
      await clean();await arm();
      for(let i=0;i<5;i++){assert.equal(await admitGoJusLogin('gojus-ci-a',a),true);await expireCooldown();}
      assert.equal(await admitGoJusLogin('gojus-ci-a',a),false);
      assert.equal((await a.rateLimitBucket.findUniqueOrThrow({where:{keyHash:ka.globalQuota}})).count,5);
      assert.equal(await admitGoJusLogin('gojus-ci-b',b),true);
      await expireCooldown();
      assert.equal(await closeGoJusAdmission({tenantId:'gojus-ci-a',userId:'gojus-ci-operator'},a),true);
      assert.equal(await gojusAdmissionOpen(b),false);
      assert.equal(await admitGoJusLogin('gojus-ci-b',b),false);
      await arm();
      assert.equal(await closeGoJusAdmission({userId:'gojus-ci-admin'},a),true);
      assert.equal(await gojusAdmissionOpen(b),false);
      assert.equal(await admitGoJusLogin('gojus-ci-b',b),false);
      await arm();
      await a.rateLimitBucket.update({where:{keyHash:GOJUS_ADMISSION_GATE},data:{resetAt:new Date(0)}});
      assert.equal(await admitGoJusLogin('gojus-ci-b',b),false);
      const failing={$transaction:async()=>{throw Error('DB unavailable');},$queryRaw:async()=>{throw Error('DB unavailable');}} as unknown as PrismaClient;
      assert.equal(await gojusAdmissionOpen(failing),false);
      assert.equal(await closeGoJusAdmission({tenantId:'gojus-ci-a',userId:'gojus-ci-operator'},failing),false);
      assert.equal(await admitGoJusLogin('gojus-ci-a',failing),false);
    }finally{await clean();await Promise.all([a.$disconnect(),b.$disconnect()]);}
});

import {reserveTransportFixture,consumeTransportFixture,transportFixtureTicketKey,transportFixtureCooldownKey} from '../lib/gojus/transport-fixture-admission';
test('synthetic transport tickets are persistent, single-use, expire and reject concurrent replay',{skip:process.env.CI!=='true'},async()=>{
  disposableOnly();
  const a=new PrismaClient(),b=new PrismaClient();
  const t=Date.now()-100;
  const ticket={issuer:'flipform-staging-test-agenciarhodes-2076s-projects.vercel.app',runId:'1'.repeat(32),issuedAtMs:t,expiresAtMs:t+20_000,packetSignature:'a'.repeat(64)};
  const other={...ticket,runId:'2'.repeat(32),packetSignature:'b'.repeat(64)};
  const expired={...ticket,runId:'3'.repeat(32),issuedAtMs:t-40_000,expiresAtMs:t-20_000};
  const ids=[transportFixtureCooldownKey,...[ticket,other,expired].map(transportFixtureTicketKey)];
  const clean=()=>a.rateLimitBucket.deleteMany({where:{keyHash:{in:ids}}});
  try{
    await clean();
    assert.equal(await consumeTransportFixture(ticket,a),false);
    assert.equal(await reserveTransportFixture(expired,a),false);
    assert.equal(await reserveTransportFixture(ticket,a),true);
    assert.equal(await reserveTransportFixture(other,b),false);
    assert.equal(await consumeTransportFixture(other,b),false);
    const attempts=await Promise.all([consumeTransportFixture(ticket,a),consumeTransportFixture(ticket,b)]);
    assert.equal(attempts.filter(Boolean).length,1);
    assert.equal(await consumeTransportFixture(ticket,b),false);
    assert.equal(await reserveTransportFixture(ticket,a),false);
    const row=await a.rateLimitBucket.findUniqueOrThrow({where:{keyHash:transportFixtureTicketKey(ticket)}});
    assert.equal(row.count,1);
  }finally{await clean();await Promise.all([a.$disconnect(),b.$disconnect()]);}
});

import {randomUUID,randomBytes,createHash,generateKeyPairSync} from 'node:crypto';
import {sealCredential} from '../lib/universal-connectors/vault';
import {GOJUS_LOGIN_URL,queryVaultBinding} from '../lib/gojus/personal-account-rules';
import {queryEnvelopeBinding} from '../workers/browser/query-login-envelope.mjs';
import {createQueryWorkerChallenge,registerQueryWorker,openRegisteredQueryOnce,signQueryConsume} from '../workers/browser/query-worker-identity.mjs';
import {reserveQueryAdmission,consumeQueryAdmission,queryAdmissionGateKey,queryAdmissionRunKey,queryAdmissionBindingKey,queryCredentialVersion,issueReservedQueryEnvelope,consumeRegisteredQueryEnvelope,queryPilotBudgetKeys,queryPreparationBudgetKeys,queryPreparationKey,prepareQueryPilotRun,changeQueryPilotGate,queryReleaseGrantReason,type QueryBinding} from '../lib/gojus/query-login-admission';

test('query admission validates live operator, separate grants, credential version, binding, gate and replay in PostgreSQL',{skip:process.env.CI!=='true'},async()=>{
  disposableOnly();
  const a=new PrismaClient(),b=new PrismaClient();
  const uid=randomUUID(),tid=randomUUID(),cid=randomUUID(),suffix=randomUUID();
  const email=suffix+'@example.invalid';
  const gateKey=queryAdmissionGateKey(tid);
  const budget=queryPilotBudgetKeys(tid);
  const preparationBudget=queryPreparationBudgetKeys(tid);
  const touched=new Set<string>([gateKey,...Object.values(budget),...Object.values(preparationBudget)]);
  const initial={keyId:'synthetic',ciphertext:'synthetic-ciphertext-v1'};
  const credentialWhere={tenantId_connectionId:{tenantId:tid,connectionId:cid}};
  const env={VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-fixture-agenciarhodes-2076s-projects.vercel.app',GOJUS_PERSONAL_ACCOUNTS_PRODUCTION_ENABLED:'1',GOJUS_PERSONAL_ACCOUNTS_PRODUCTION_TENANT_ID:tid,GOJUS_PERSONAL_ACCOUNTS_ENABLED:'0',GOJUS_QUERY_LOGIN_ADMISSION_ENABLED:'1',GOJUS_TRANSPORT_FIXTURE_ENABLED:'0',FLIP_BROWSER_QA_ENABLED:'0',GOJUS_LOGIN_CONFIG_ENABLED:'0',GOJUS_LOGIN_TEST_ENABLED:'0',GOJUS_PILOT_FIXTURE_ENABLED:'0'};
  let epoch='';
  const arm=async()=>{
    const now=new Date(Date.now()-1000),expiry=new Date(Date.now()+600_000);
    const data={count:1,resetAt:expiry,updatedAt:now};
    const gate=await a.rateLimitBucket.upsert({where:{keyHash:gateKey},create:{keyHash:gateKey,...data},update:data});
    epoch=createHash('sha256').update(JSON.stringify(['gojus-query-admission:v1','epoch',gate.updatedAt.toISOString(),gate.resetAt.toISOString()])).digest('hex');
  };
  const proof={sessionVersion:0,mfaVerifiedAt:Math.floor(Date.now()/1000)-1};
  function fixture(patch:Partial<QueryBinding['scope']>={}):QueryBinding{
    const t=Date.now()-100;
    const result:QueryBinding={scope:{operation:'ai_query_login',runId:randomBytes(16).toString('hex'),tenantId:tid,actorId:uid,credentialId:cid,credentialVersion:queryCredentialVersion(initial),issuedAtMs:t,expiresAtMs:t+20_000,...patch},recipientFingerprint:'a'.repeat(64),packetFingerprint:'b'.repeat(64)};
    touched.add(queryAdmissionRunKey(result.scope));touched.add(queryAdmissionBindingKey(result,proof,epoch));
    return result;
  }
  try{
    await a.tenant.create({data:{id:tid,name:'Synthetic query admission',slug:'query-ci-'+suffix}});
    await a.user.create({data:{id:uid,email,name:'Synthetic developer',passwordHash:'synthetic',mfaEnabledAt:new Date(),sessionVersion:0}});
    await a.tenantUser.create({data:{tenantId:tid,userId:uid,role:'owner',status:'active'}});
    await a.developerTenantGrant.create({data:{tenantId:tid,userId:uid,grantedById:uid}});
    await a.allowedUser.create({data:{tenantId:tid,email,role:'owner',active:true,status:'active'}});
    for(const feature of ['gojus_robot','gojus_personal_accounts'])await a.tenantEntitlementGrant.create({data:{tenantId:tid,feature,enabled:true,reason:'synthetic CI',approvedBy:uid,startsAt:new Date(Date.now()-60_000),expiresAt:new Date(Date.now()+900_000)}});
    await a.universalConnection.create({data:{id:cid,tenantId:tid,providerId:'gojus_browser',authMethod:'browser_login:ai_query:v1',enabled:false}});
    await a.universalConnectionCredential.create({data:{tenantId:tid,connectionId:cid,...initial}});
    assert.equal(await reserveQueryAdmission(fixture(),proof,a,env),false);
    await arm();
    const first=fixture();
    assert.equal(await reserveQueryAdmission(first,proof,a,{...env,GOJUS_QUERY_LOGIN_ADMISSION_ENABLED:'0'}),false);
    assert.equal(await reserveQueryAdmission(first,proof,a,{...env,GOJUS_TRANSPORT_FIXTURE_ENABLED:'1'}),false);
    assert.equal(await reserveQueryAdmission(first,{...proof,mfaVerifiedAt:proof.mfaVerifiedAt-600},a,env),false);
    assert.equal(await consumeQueryAdmission(first,proof,a,env),false);
    assert.equal(await reserveQueryAdmission(first,proof,a,env),true);
    assert.equal(await reserveQueryAdmission(first,proof,b,env),false);
    assert.equal(await reserveQueryAdmission({...first,packetFingerprint:'c'.repeat(64)},proof,b,env),false);
    assert.equal(await consumeQueryAdmission({...first,packetFingerprint:'c'.repeat(64)},proof,b,env),false);
    assert.equal(await consumeQueryAdmission({...first,recipientFingerprint:'d'.repeat(64)},proof,b,env),false);
    const outcomes=await Promise.all([consumeQueryAdmission(first,proof,a,env),consumeQueryAdmission(first,proof,b,env)]);
    assert.equal(outcomes.filter(Boolean).length,1);
    assert.equal(await consumeQueryAdmission(first,proof,b,env),false);
    assert.equal((await a.rateLimitBucket.findUniqueOrThrow({where:{keyHash:queryAdmissionRunKey(first.scope)}})).count,1);
    const rotated=fixture();
    assert.equal(await reserveQueryAdmission(rotated,proof,a,env),true);
    await a.universalConnectionCredential.update({where:credentialWhere,data:{ciphertext:'synthetic-ciphertext-v2'}});
    assert.equal(await consumeQueryAdmission(rotated,proof,b,env),false);
    await a.universalConnectionCredential.update({where:credentialWhere,data:initial});
    const loggedOut=fixture();
    assert.equal(await reserveQueryAdmission(loggedOut,proof,a,env),true);
    await a.user.update({where:{id:uid},data:{sessionVersion:1}});
    assert.equal(await consumeQueryAdmission(loggedOut,proof,b,env),false);
    await a.user.update({where:{id:uid},data:{sessionVersion:0}});
    const revoked=fixture();
    assert.equal(await reserveQueryAdmission(revoked,proof,a,env),true);
    await a.developerTenantGrant.update({where:{tenantId_userId:{tenantId:tid,userId:uid}},data:{revokedAt:new Date()}});
    assert.equal(await consumeQueryAdmission(revoked,proof,b,env),false);
    await a.developerTenantGrant.update({where:{tenantId_userId:{tenantId:tid,userId:uid}},data:{revokedAt:null}});
    const grantRevoked=fixture();
    assert.equal(await reserveQueryAdmission(grantRevoked,proof,a,env),true);
    await a.tenantEntitlementGrant.updateMany({where:{tenantId:tid,feature:'gojus_robot'},data:{revokedAt:new Date()}});
    assert.equal(await consumeQueryAdmission(grantRevoked,proof,b,env),false);
    await a.tenantEntitlementGrant.updateMany({where:{tenantId:tid,feature:'gojus_robot'},data:{revokedAt:null}});
    const stopped=fixture();
    assert.equal(await reserveQueryAdmission(stopped,proof,a,env),true);
    await a.rateLimitBucket.update({where:{keyHash:gateKey},data:{count:0,updatedAt:new Date(),resetAt:new Date()}});
    assert.equal(await consumeQueryAdmission(stopped,proof,b,env),false);
    // End-to-end local vault -> signed envelope -> durable consume -> ephemeral recipient.
    // No real credentials, remote worker, network or browser.
    await arm();
    const signer=generateKeyPairSync('ed25519'),workerSigner=generateKeyPairSync('ed25519');
    const workerHost='flip-browser-fixture-agenciarhodes-2076s-projects.vercel.app';
    const vault={id:'synthetic-query-key',bytes:Buffer.alloc(32,17)};
    const login={email:'query-fixture@example.invalid',password:'synthetic-query-password'};
    const encrypted=sealCredential(JSON.stringify({...login,url:GOJUS_LOGIN_URL}),queryVaultBinding(tid,cid),vault);
    await a.universalConnectionCredential.update({where:credentialWhere,data:encrypted});
    const issuerEnv={...env,GOJUS_QUERY_WORKER_IDENTITY_ENABLED:'1',GOJUS_QUERY_WORKER_HOST:workerHost,GOJUS_QUERY_WORKER_PUBLIC_KEY:workerSigner.publicKey.export({format:'der',type:'spki'}).toString('base64url'),GOJUS_QUERY_VAULT_TRANSPORT_ENABLED:'1',GOJUS_PRODUCTION_VAULT_KEY:vault.bytes.toString('base64url'),GOJUS_PRODUCTION_VAULT_KEY_ID:vault.id,GOJUS_QUERY_ISSUER_SIGNING_KEY:signer.privateKey.export({format:'der',type:'pkcs8'}).toString('base64url')};
    const actor={tenantId:tid,actorId:uid};
    const prepare=async()=>{
      const result=await prepareQueryPilotRun(actor,proof,a,issuerEnv);
      assert.ok(result);
      touched.add(queryAdmissionRunKey(result.scope));
      touched.add(queryPreparationKey(result.scope,result.proof,epoch,result.request.issuerSignature));
      return result;
    };
    const releaseEnv={...issuerEnv,GOJUS_QUERY_EXTERNAL_LOGIN_ENABLED:'1',GOJUS_QUERY_RELEASE_KEYS_VERIFIED:'1'};
    const releaseReason=queryReleaseGrantReason(releaseEnv);
    assert.ok(releaseReason);
    assert.notEqual(queryReleaseGrantReason({...releaseEnv,VERCEL_URL:'flipform-other-agenciarhodes-2076s-projects.vercel.app'}),releaseReason);
    assert.equal(await prepareQueryPilotRun(actor,proof,a,releaseEnv),null);
    const releaseGrant=await a.tenantEntitlementGrant.create({data:{tenantId:tid,feature:'gojus_robot',reason:releaseReason,approvedBy:uid,enabled:true,startsAt:new Date(Date.now()-1000),expiresAt:new Date(Date.now()+900_000)}});
    const issued=await prepare();
    await a.tenantEntitlementGrant.update({where:{id:releaseGrant.id},data:{revokedAt:new Date()}});
    assert.equal(issued.scope.credentialId,cid);
    assert.equal(issued.scope.credentialVersion,queryCredentialVersion(encrypted));
    assert.equal(await prepareQueryPilotRun(actor,proof,b,issuerEnv),null);
    assert.equal(await prepareQueryPilotRun({...actor,actorId:randomUUID()},proof,a,issuerEnv),null);
    const registered=(request:ReturnType<typeof createQueryWorkerChallenge>)=>registerQueryWorker({request,issuerHost:env.VERCEL_URL,workerHost,issuerKey:signer.publicKey,workerSigningKey:workerSigner.privateKey});
    const registeredReceiver=registered(issued.request);
    const unprepared=registered(createQueryWorkerChallenge({scope:issued.scope,issuerHost:env.VERCEL_URL,workerHost,signingKey:signer.privateKey}));
    assert.equal(await issueReservedQueryEnvelope(issued.scope,proof,unprepared.registration,a,issuerEnv),null);
    const {recipient:receiver,registration}=registeredReceiver;
    assert.equal(await issueReservedQueryEnvelope(issued.scope,proof,receiver.recipientPublicKey,a,issuerEnv),null);
    assert.equal(await issueReservedQueryEnvelope(issued.scope,proof,{...registration,workerSignature:'x'.repeat(86)},a,issuerEnv),null);
    assert.equal(await issueReservedQueryEnvelope(issued.scope,proof,registration,a,{...issuerEnv,GOJUS_QUERY_WORKER_IDENTITY_ENABLED:'0'}),null);
    assert.equal(await issueReservedQueryEnvelope(issued.scope,proof,registration,a,{...issuerEnv,GOJUS_QUERY_VAULT_TRANSPORT_ENABLED:'0'}),null);
    assert.equal(await issueReservedQueryEnvelope(issued.scope,proof,registration,a,{...issuerEnv,GOJUS_PRODUCTION_VAULT_KEY_ID:'wrong-key'}),null);
    assert.equal(await a.rateLimitBucket.count({where:{keyHash:queryAdmissionRunKey(issued.scope)}}),0);
    assert.equal(await issueReservedQueryEnvelope(issued.scope,proof,registration,a,releaseEnv),null);
    const packet=await issueReservedQueryEnvelope(issued.scope,proof,registration,a,issuerEnv);
    assert.ok(packet);
    const binding=queryEnvelopeBinding(packet) as QueryBinding;
    touched.add(queryAdmissionBindingKey(binding,proof,epoch));
    assert.ok(!JSON.stringify(packet).includes(login.password));
    assert.equal(await issueReservedQueryEnvelope(issued.scope,proof,registration,b,issuerEnv),null);
    let handled=0;
    const signedClaim=signQueryConsume({registration,binding,workerSigningKey:workerSigner.privateKey});
    assert.equal(await consumeRegisteredQueryEnvelope(issued.scope,proof,registration,{...signedClaim,workerSignature:'x'.repeat(86)},b,issuerEnv),null);
    assert.equal(await consumeRegisteredQueryEnvelope(issued.scope,proof,registration,signedClaim,b,{...issuerEnv,GOJUS_QUERY_WORKER_IDENTITY_ENABLED:'0'}),null);
    assert.equal(await openRegisteredQueryOnce({registered:registeredReceiver,packet,issuerKey:signer.publicKey,workerSigningKey:workerSigner.privateKey,requestConsume:(r:unknown,c:unknown)=>consumeRegisteredQueryEnvelope(issued.scope,proof,r,c,b,issuerEnv),handle:async (plain:Buffer)=>{assert.deepEqual(JSON.parse(plain.toString('utf8')),login);handled++;}}),true);
    assert.equal(await consumeRegisteredQueryEnvelope(issued.scope,proof,registration,signedClaim,b,issuerEnv),null);
    assert.equal(handled,1);
    assert.equal(await receiver.openOnce(packet,async()=>true,async()=>{handled++;}),false);
    await a.rateLimitBucket.update({where:{keyHash:preparationBudget.cooldown},data:{resetAt:new Date(0)}});
    await a.rateLimitBucket.update({where:{keyHash:preparationBudget.quota},data:{count:5}});
    assert.equal(await prepareQueryPilotRun(actor,proof,a,issuerEnv),null);
    await a.rateLimitBucket.update({where:{keyHash:preparationBudget.quota},data:{count:1}});
    const blocked=await prepare();
    const registeredBlocked=registered(blocked.request);
    const {registration:blockedRegistration}=registeredBlocked;
    assert.equal(await issueReservedQueryEnvelope(blocked.scope,proof,blockedRegistration,a,issuerEnv),null);
    assert.equal((await a.rateLimitBucket.findUniqueOrThrow({where:{keyHash:budget.quota}})).count,1);
    await a.rateLimitBucket.update({where:{keyHash:budget.cooldown},data:{resetAt:new Date(0)}});
    await a.rateLimitBucket.update({where:{keyHash:budget.quota},data:{count:5}});
    assert.equal(await issueReservedQueryEnvelope(blocked.scope,proof,blockedRegistration,a,issuerEnv),null);
    await a.rateLimitBucket.update({where:{keyHash:budget.quota},data:{count:1}});
    const blockedPacket=await issueReservedQueryEnvelope(blocked.scope,proof,blockedRegistration,a,issuerEnv);
    assert.ok(blockedPacket);
    touched.add(queryAdmissionBindingKey(queryEnvelopeBinding(blockedPacket) as QueryBinding,proof,epoch));
    assert.equal(await changeQueryPilotGate({tenantId:tid,actorId:uid},proof,'stop',a,{...issuerEnv,GOJUS_QUERY_LOGIN_ADMISSION_ENABLED:'0'}),true);
    assert.equal(await openRegisteredQueryOnce({registered:registeredBlocked,packet:blockedPacket,issuerKey:signer.publicKey,workerSigningKey:workerSigner.privateKey,requestConsume:(r:unknown,c:unknown)=>consumeRegisteredQueryEnvelope(blocked.scope,proof,r,c,b,issuerEnv),handle:async()=>{handled++;}}),false);
    assert.equal(handled,1);
    assert.equal(await issueReservedQueryEnvelope(fixture({credentialVersion:queryCredentialVersion(encrypted)}).scope,proof,blockedRegistration,a,issuerEnv),null);
    assert.equal(await changeQueryPilotGate({tenantId:tid,actorId:uid},proof,'arm',a,{...issuerEnv,GOJUS_QUERY_LOGIN_ADMISSION_ENABLED:'0'}),false);
    await a.tenantEntitlementGrant.updateMany({where:{tenantId:tid},data:{expiresAt:new Date(Date.now()+1_800_000)}});
    assert.equal(await changeQueryPilotGate({tenantId:tid,actorId:uid},proof,'arm',a,issuerEnv),true);
    assert.equal(await changeQueryPilotGate({tenantId:tid,actorId:uid},proof,'arm',b,issuerEnv),false);
    assert.equal(await consumeRegisteredQueryEnvelope(blocked.scope,proof,blockedRegistration,signQueryConsume({registration:blockedRegistration,binding:queryEnvelopeBinding(blockedPacket),workerSigningKey:workerSigner.privateKey}),b,issuerEnv),null);
    assert.equal(await changeQueryPilotGate({tenantId:tid,actorId:uid},proof,'stop',a,issuerEnv),true);
    assert.equal(await a.auditLog.count({where:{tenantId:tid,entityType:'gojus_query_gate'}}),3);
    await a.universalConnectionCredential.update({where:credentialWhere,data:initial});
    const expiredAt=Date.now()-1000;
    await arm();
    assert.equal(await reserveQueryAdmission(fixture({issuedAtMs:expiredAt-20_000,expiresAtMs:expiredAt}),proof,a,env),false);
    assert.equal(await reserveQueryAdmission(fixture({tenantId:randomUUID()}),proof,a,env),false);
    const fail={$transaction:async()=>{throw Error('DB unavailable');}} as unknown as PrismaClient;
    assert.equal(await reserveQueryAdmission(fixture(),proof,fail,env),false);
    assert.equal(await consumeQueryAdmission(fixture(),proof,fail,env),false);
    assert.equal(await a.universalConnectionAudit.count({where:{tenantId:tid,connectionId:cid,action:'gojus.query_admission.consumed'}}),2);
  }finally{
    await a.rateLimitBucket.deleteMany({where:{keyHash:{in:[...touched]}}});
    await a.universalConnectionAudit.deleteMany({where:{tenantId:tid}});
    await a.universalConnectionCredential.deleteMany({where:{tenantId:tid}});
    await a.universalConnection.deleteMany({where:{tenantId:tid}});
    await a.tenantEntitlementGrant.deleteMany({where:{tenantId:tid}});
    await a.developerTenantGrant.deleteMany({where:{tenantId:tid}});
    await a.allowedUser.deleteMany({where:{tenantId:tid}});
    await a.tenantUser.deleteMany({where:{tenantId:tid}});
    await a.user.deleteMany({where:{id:uid}});
    await a.tenant.deleteMany({where:{id:tid}});
    await Promise.all([a.$disconnect(),b.$disconnect()]);
  }
});

import {reserveQueryProbe,consumeQueryProbe,queryProbeConsumed,probeCooldownKey,probeTicketKey} from '../lib/gojus/query-oidc-probe-admission';
test('OIDC probe uses independent durable one-use nonce and cooldown',{skip:process.env.CI!=='true'},async()=>{
  disposableOnly();
  const a=new PrismaClient(),b=new PrismaClient(),tenant=randomUUID(),now=Date.now()-100;
  const packet={issuer:'flipform-fixture-agenciarhodes-2076s-projects.vercel.app',worker:'flip-browser-fixture-agenciarhodes-2076s-projects.vercel.app',runId:randomBytes(16).toString('hex'),issuedAtMs:now,expiresAtMs:now+20_000};
  const other={...packet,runId:randomBytes(16).toString('hex')};
  try{
    assert.equal(await consumeQueryProbe(tenant,packet,a),false);
    assert.equal(await reserveQueryProbe(tenant,packet,a),true);
    assert.equal(await reserveQueryProbe(tenant,other,b),false);
    assert.equal(await queryProbeConsumed(tenant,packet,b),false);
    assert.equal(await consumeQueryProbe(tenant,other,b),false);
    const attempts=await Promise.all([consumeQueryProbe(tenant,packet,a),consumeQueryProbe(tenant,packet,b)]);
    assert.equal(attempts.filter(Boolean).length,1);
    assert.equal(await queryProbeConsumed(tenant,packet,a),true);
    assert.equal(await consumeQueryProbe(tenant,packet,b),false);
  }finally{
    await a.rateLimitBucket.deleteMany({where:{keyHash:{in:[probeCooldownKey(tenant),probeTicketKey(tenant,packet),probeTicketKey(tenant,other)]}}});
    await Promise.all([a.$disconnect(),b.$disconnect()]);
  }
});
