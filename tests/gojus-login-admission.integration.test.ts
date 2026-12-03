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
