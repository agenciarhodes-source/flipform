import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { readOperationResource } from '../lib/operation-access/qa-read';
import { readOperationMetrics } from '../lib/operation-access/qa-metrics';
import { isDisposableOperationDb, operationQaAllowed, operationQaApiPermitted, operationQaRequestPermitted, parseOperationReadQuery } from '../lib/operation-access/qa-read-policy';

test('QA route rejects hosted, nonlocal database, and arbitrary query scope', () => {
  const url = 'postgresql://postgres:postgres@127.0.0.1:5432/flipform_ci?schema=public';
  const env = { CI: 'true', CC02_OPERATION_QA_ENABLED: '1', DATABASE_URL: url, DIRECT_URL: url };
  assert.equal(operationQaAllowed(env, 'localhost'), true);
  assert.equal(operationQaAllowed({...env, VERCEL: '1'}, 'localhost'), false);
  assert.equal(operationQaAllowed({...env, DIRECT_URL: 'postgresql://postgres:x@remote:5432/flipform_ci'}, 'localhost'), false);
  assert.equal(operationQaAllowed(env, 'example.invalid'), false);
  assert.equal(operationQaAllowed({...env, CC02_OPERATION_QA_ENABLED: '0'}, 'localhost'), false);
  assert.equal(isDisposableOperationDb(url + '&host=remote'), false);
  assert.deepEqual(parseOperationReadQuery(new URLSearchParams('resource=leads&id=abc')), {resource:'leads',id:'abc'});
  for (const input of ['resource=leads&tenantId=b','resource=leads&resource=pipelines','resource=leads&id=','resource=leads&id=a&id=b','resource=messages']) {
    assert.equal(parseOperationReadQuery(new URLSearchParams(input)), null);
  }
});

test('PostgreSQL: reserved pipeline, ownership, direct IDs, number pairing, revocation', {skip: process.env.CI !== 'true'}, async () => {
  if (!isDisposableOperationDb(process.env.DATABASE_URL) || !isDisposableOperationDb(process.env.DIRECT_URL)) throw new Error('Local QA database required');
  const db = new PrismaClient();
  const rollback = new Error('synthetic rollback');
  const suffix = randomUUID().slice(0, 12);
  try {
    await db.$transaction(async tx => {
      const a = await tx.tenant.create({data:{name:'QA synthetic A',slug:'cc02-qa-a-'+suffix}});
      const b = await tx.tenant.create({data:{name:'QA synthetic B',slug:'cc02-qa-b-'+suffix}});
      const makeMember = async (role:'owner'|'agent', label:string) => {
        const u = await tx.user.create({data:{name:'QA '+label,email:label+'-'+suffix+'@example.invalid',passwordHash:'synthetic-unusable'}});
        const m = await tx.tenantUser.create({data:{tenantId:a.id,userId:u.id,role}});
        return {id:m.id,tenantId:a.id,userId:u.id,role};
      };
      const owner = await makeMember('owner','owner');
      const sales = await makeMember('agent','sales');
      const credit = await makeMember('agent','credit');
      const sp = await tx.pipeline.create({data:{tenantId:a.id,name:'Sales'}});
      const cp = await tx.pipeline.create({data:{tenantId:a.id,name:'Credit'}});
      const bp = await tx.pipeline.create({data:{tenantId:b.id,name:'Other tenant'}});
      const ss = await tx.pipelineStage.create({data:{pipelineId:sp.id,name:'New',orderIndex:0}});
      const cs = await tx.pipelineStage.create({data:{pipelineId:cp.id,name:'New',orderIndex:0}});
      const sw = await tx.tenantWhatsAppConnection.create({data:{tenantId:a.id,wabaId:'qa-'+suffix,phoneNumberId:'sales-'+suffix,connectedAt:new Date('2026-01-01')}});
      const cw = await tx.tenantWhatsAppConnection.create({data:{tenantId:a.id,wabaId:'qa-'+suffix,phoneNumberId:'credit-'+suffix,connectedAt:new Date('2026-02-01')}});
      await tx.operationAccessConfig.create({data:{tenantId:a.id,enabled:true}});
      await tx.reservedOperation.create({data:{tenantId:a.id,pipelineId:cp.id,whatsappConnectionId:cw.id}});
      await tx.operationMemberRestriction.create({data:{tenantId:a.id,membershipId:credit.id}});
      await tx.operationMemberGrant.create({data:{tenantId:a.id,membershipId:credit.id,pipelineId:cp.id}});
      const sl = await tx.lead.create({data:{tenantId:a.id,pipelineId:sp.id,stageId:ss.id,assignedTo:sales.userId,name:'Synthetic sales',phone:'000000000'}});
      const cl = await tx.lead.create({data:{tenantId:a.id,pipelineId:cp.id,stageId:cs.id,assignedTo:credit.userId,name:'Synthetic credit',phone:'000000000'}});
      const wrong = await tx.lead.create({data:{tenantId:a.id,pipelineId:sp.id,stageId:ss.id,assignedTo:credit.userId,name:'Wrong assigned operation'}});
      const makeChat = async (channel:string, number:string|null, leadId:string, label:string) => {
        const e = await tx.externalContactIdentity.create({data:{tenantId:a.id,channel,externalUserId:label+'-'+suffix}});
        return tx.conversation.create({data:{tenantId:a.id,channel,externalContactIdentityId:e.id,whatsappConnectionId:number,leadId,assignedTo:credit.userId}});
      };
      const cc = await makeChat('whatsapp',cw.id,cl.id,'correct');
      const cross = await makeChat('whatsapp',sw.id,cl.id,'cross');
      const direct = await makeChat('instagram',null,cl.id,'direct');
      const legacy = await makeChat('whatsapp',null,cl.id,'legacy');
      const ids = async (identity:typeof owner, resource:'pipelines'|'leads'|'conversations',id?:string) =>
        (await readOperationResource(tx,identity,{resource,id}))?.map(r=>r.id).sort() ?? null;
      assert.deepEqual(await ids(owner,'pipelines'),[sp.id,cp.id].sort());
      assert.deepEqual(await ids(sales,'pipelines'),[sp.id]);
      assert.deepEqual(await ids(credit,'pipelines'),[cp.id]);
      assert.deepEqual(await ids(credit,'pipelines',bp.id),[]);
      assert.deepEqual(await ids(credit,'leads'),[cl.id]);
      assert.deepEqual(await ids(credit,'leads',wrong.id),[]);
      assert.deepEqual(await ids(sales,'leads',cl.id),[]);
      assert.deepEqual(await ids(sales,'leads'),[sl.id]);
      assert.deepEqual(await ids(credit,'conversations'),[cc.id]);
      assert.deepEqual(await ids(sales,'conversations',cc.id),[]);
      for (const chat of [cross,direct,legacy]) assert.deepEqual(await ids(credit,'conversations',chat.id),[]);
      await tx.lead.update({where:{id:cl.id},data:{status:'won'}});
      const ownerMetrics=await readOperationMetrics(tx,owner);
      assert.equal(ownerMetrics?.totalLeads,3);
      assert.equal(ownerMetrics?.pipelines.find(p=>p.pipelineId===sp.id)?.total,2);
      assert.equal(ownerMetrics?.pipelines.find(p=>p.pipelineId===cp.id)?.won,1);
      const salesMetrics=await readOperationMetrics(tx,sales);
      assert.deepEqual(salesMetrics?.pipelines,[{pipelineId:sp.id,name:'Sales',total:1,open:1,won:0,lost:0}]);
      const creditMetrics=await readOperationMetrics(tx,credit);
      assert.deepEqual(creditMetrics?.pipelines,[{pipelineId:cp.id,name:'Credit',total:1,open:0,won:1,lost:0}]);
      assert.equal(creditMetrics?.totalLeads,1);
      await tx.operationMemberGrant.update({where:{tenantId_membershipId_pipelineId:{tenantId:a.id,membershipId:credit.id,pipelineId:cp.id}},data:{revokedAt:new Date()}});
      assert.equal(await ids(credit,'pipelines'),null);
      assert.equal(await ids(credit,'leads'),null);
      assert.equal(await ids(credit,'conversations'),null);
      assert.equal(await readOperationMetrics(tx,credit),null);
      throw rollback;
    },{timeout:30000});
  } catch (e) {
    if (e !== rollback) throw e;
  } finally { await db.$disconnect(); }
});

test('QA session wrapper fence permits only reviewed exact GET routes', () => {
  const url='postgresql://postgres:postgres@127.0.0.1:5432/flipform_ci?schema=public';
  const env={CI:'true',CC02_OPERATION_QA_ENABLED:'1',DATABASE_URL:url,DIRECT_URL:url};
  for(const path of ['/api/pipelines','/api/leads','/api/inbox/conversations','/api/operation-access/qa/read','/api/pipelines/id-1','/api/leads/id-2']){
    assert.equal(operationQaApiPermitted(env,'localhost','GET',path),true);
    for(const method of ['POST','PUT','PATCH','DELETE','HEAD'])assert.equal(operationQaApiPermitted(env,'localhost',method,path),false);
  }
  for(const path of ['/api/dashboard','/api/leads/id-2/notes','/api/inbox/conversations/id-1','/api/leads/export/all','/api/leads/id%2F2','/api/integrations/cessao-credit/config','/api/pipelines/']){
    assert.equal(operationQaApiPermitted(env,'localhost','GET',path),false);
  }
  assert.equal(operationQaApiPermitted(env,'remote.invalid','GET','/api/leads'),false);
  assert.equal(operationQaApiPermitted({...env,DIRECT_URL:'postgresql://postgres:x@remote:5432/flipform_ci'},'localhost','GET','/api/leads'),false);
  assert.equal(operationQaApiPermitted({...env,CC02_OPERATION_QA_ENABLED:'0'},'localhost','POST','/api/leads'),true);
  assert.equal(operationQaApiPermitted({...env,VERCEL:'1'},'example.invalid','POST','/api/leads'),true);
});

test('QA HTTP perimeter allows only exact synthetic GET endpoints',()=>{
  const url='postgresql://postgres:postgres@127.0.0.1:5432/flipform_ci?schema=public';
  const env={CI:'true',CC02_OPERATION_QA_ENABLED:'1',DATABASE_URL:url,DIRECT_URL:url};
  for(const path of ['/api/operation-access/qa/read','/api/operation-access/qa/metrics']){
    assert.equal(operationQaRequestPermitted(env,'localhost','GET',path),true);
    assert.equal(operationQaApiPermitted(env,'localhost','GET',path),true);
    assert.equal(operationQaRequestPermitted(env,'localhost','POST',path),false);
    assert.equal(operationQaRequestPermitted(env,'localhost','GET',path+'/'),false);
  }
  for(const path of ['/dashboard','/kanban','/api/dashboard','/api/leads','/api/leads/export','/api/leads/id-1','/api/inbox/conversations','/api/v1/leads','/api/webhooks/whatsapp','/api/auth/login','/admin','/integrations']){
    assert.equal(operationQaRequestPermitted(env,'localhost','GET',path),false);
  }
  assert.equal(operationQaRequestPermitted(env,'example.invalid','GET','/api/operation-access/qa/read'),false);
  assert.equal(operationQaRequestPermitted({...env,DIRECT_URL:undefined},'localhost','GET','/api/operation-access/qa/read'),false);
  assert.equal(operationQaRequestPermitted({...env,CC02_OPERATION_QA_ENABLED:'0'},'localhost','POST','/api/leads'),true);
  assert.equal(operationQaRequestPermitted({...env,VERCEL:'1'},'example.invalid','GET','/dashboard'),true);
});


test('staging perimeter is tenant-bound, opt-in, deny by default and never enabled on production',async()=>{
  const {stagingOperationPerimeterEnabled,stagingOperationReadAllowed,stagingOperationApiPermitted,STAGING_OPERATION_READ}=await import('../lib/operation-access/staging-perimeter');
  const tenant='77d013d1-d7f2-4ee8-b311-d6efed740002';
  const other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const env={CESSAO_DEDICATED_STAGING:'1',DATABASE_URL:'postgresql://dummy:dummy@ep-green-glitter-bct9khsa-pooler.c-16.us-east-1.aws.neon.tech/flipform_staging?sslmode=require',DIRECT_URL:'postgresql://dummy:dummy@ep-green-glitter-bct9khsa.c-16.us-east-1.aws.neon.tech/flipform_staging?sslmode=require',VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-cessao-staging-abc123-agenciarhodes-2076s-projects.vercel.app',
    CESSAO_CONFIG_STAGING_TENANT_ID:tenant,CESSAO_CONFIG_STAGING_ENABLED:'1',CESSAO_OPERATION_PERIMETER_ENABLED:'1'};
  assert.equal(stagingOperationPerimeterEnabled(env,tenant),true);
  assert.equal(stagingOperationReadAllowed(env,tenant),false);
  assert.equal(stagingOperationApiPermitted(env,tenant,'GET',STAGING_OPERATION_READ),false);
  const readEnv={...env,CESSAO_OPERATION_READ_ENABLED:'1',CESSAO_STAGING_HTTP_QUARANTINE:'1'};
  assert.equal(stagingOperationApiPermitted(readEnv,tenant,'GET',STAGING_OPERATION_READ),true);
  for(const method of ['POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])assert.equal(stagingOperationApiPermitted(readEnv,tenant,method,STAGING_OPERATION_READ),false);
  for(const path of ['/api/leads','/api/pipelines','/api/inbox/conversations','/api/dashboard','/api/integrations/cessao-credit/config',STAGING_OPERATION_READ+'/',STAGING_OPERATION_READ+'/extra'])assert.equal(stagingOperationApiPermitted(readEnv,tenant,'GET',path),false);
  assert.equal(stagingOperationApiPermitted(readEnv,other,'POST','/api/leads'),false);
  assert.equal(stagingOperationReadAllowed(readEnv,other),false);
  for(const invalid of [{...readEnv,VERCEL_URL:'flipform-production-abc123-agenciarhodes-2076s-projects.vercel.app'},{...readEnv,VERCEL_URL:'flipform-cessao-staging-abc123-agenciarhodes-2076s-projects.vercel.app.attacker.invalid'},{...readEnv,VERCEL_ENV:'preview'},{...readEnv,VERCEL:'0'},{...readEnv,CESSAO_CONFIG_STAGING_ENABLED:'0'},{...readEnv,CESSAO_OPERATION_PERIMETER_ENABLED:'0'}]){
    assert.equal(stagingOperationPerimeterEnabled(invalid,tenant),false);
    assert.equal(stagingOperationReadAllowed(invalid,tenant),false);
    const deploymentQuarantined=invalid.VERCEL==='1'&&invalid.VERCEL_ENV==='production'&&invalid.VERCEL_URL===readEnv.VERCEL_URL;
    assert.equal(stagingOperationApiPermitted(invalid,tenant,'POST','/api/leads'),!deploymentQuarantined);
  }
});

test('staging HTTP quarantine blocks public, M2M, webhook, cron and SSR entry points before auth',async()=>{
  const {stagingHttpQuarantineEnabled,stagingHttpRequestPermitted,stagingOperationReadAllowed,stagingOperationApiPermitted,STAGING_OPERATION_READ}=await import('../lib/operation-access/staging-perimeter');
  const tenant='77d013d1-d7f2-4ee8-b311-d6efed740002',other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const env={CESSAO_DEDICATED_STAGING:'1',DATABASE_URL:'postgresql://dummy:dummy@ep-green-glitter-bct9khsa-pooler.c-16.us-east-1.aws.neon.tech/flipform_staging?sslmode=require',DIRECT_URL:'postgresql://dummy:dummy@ep-green-glitter-bct9khsa.c-16.us-east-1.aws.neon.tech/flipform_staging?sslmode=require',VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-cessao-staging-abc123-agenciarhodes-2076s-projects.vercel.app',
    CESSAO_CONFIG_STAGING_TENANT_ID:tenant,CESSAO_CONFIG_STAGING_ENABLED:'1',CESSAO_OPERATION_PERIMETER_ENABLED:'1',CESSAO_OPERATION_READ_ENABLED:'1',CESSAO_STAGING_HTTP_QUARANTINE:'1'};
  assert.equal(stagingHttpQuarantineEnabled(env),true);
  assert.equal(stagingHttpRequestPermitted(env,'GET',STAGING_OPERATION_READ),true);
  assert.equal(stagingOperationApiPermitted(env,other,'GET',STAGING_OPERATION_READ),false);
  for(const path of ['/','/dashboard','/login','/api/auth/login','/api/v1/leads','/api/webhooks/whatsapp','/api/cron','/api/internal/jobs','/api/operation-access/qa/read',STAGING_OPERATION_READ+'/',STAGING_OPERATION_READ+'/extra']){
    for(const method of ['GET','POST','PUT','PATCH','DELETE'])assert.equal(stagingHttpRequestPermitted(env,method,path),false);
  }
  for(const method of ['HEAD','OPTIONS','POST','PUT','PATCH','DELETE'])assert.equal(stagingHttpRequestPermitted(env,method,STAGING_OPERATION_READ),false);
  for(const invalid of [{...env,CESSAO_CONFIG_STAGING_TENANT_ID:''},{...env,CESSAO_CONFIG_STAGING_ENABLED:'0'},{...env,CESSAO_OPERATION_PERIMETER_ENABLED:'0'},{...env,CESSAO_OPERATION_READ_ENABLED:'0'}]){
    assert.equal(stagingHttpQuarantineEnabled(invalid),true);
    assert.equal(stagingHttpRequestPermitted(invalid,'GET',STAGING_OPERATION_READ),false);
    assert.equal(stagingHttpRequestPermitted(invalid,'POST','/api/webhooks/whatsapp'),false);
    assert.equal(stagingOperationApiPermitted(invalid,other,'GET',STAGING_OPERATION_READ),false);
  }
  const noQuarantine={...env,CESSAO_STAGING_HTTP_QUARANTINE:'0'};
  assert.equal(stagingOperationReadAllowed(noQuarantine,tenant),false);
  assert.equal(stagingOperationApiPermitted(noQuarantine,tenant,'GET',STAGING_OPERATION_READ),false);
  assert.equal(stagingHttpRequestPermitted(noQuarantine,'POST','/api/webhooks/whatsapp'),true);
  const production={...env,VERCEL_URL:'flipform-production-abc123-agenciarhodes-2076s-projects.vercel.app'};
  assert.equal(stagingHttpQuarantineEnabled(production),false);
  assert.equal(stagingHttpRequestPermitted(production,'POST','/api/webhooks/whatsapp'),true);
  assert.equal(stagingOperationReadAllowed(production,tenant),false);
});

test('actual middleware rejects alternate HTTP routes in staging quarantine',async()=>{
  const {NextRequest}=await import('next/server');
  const {middleware}=await import('../middleware');
  const env={CESSAO_DEDICATED_STAGING:'1',DATABASE_URL:'postgresql://dummy:dummy@ep-green-glitter-bct9khsa-pooler.c-16.us-east-1.aws.neon.tech/flipform_staging?sslmode=require',DIRECT_URL:'postgresql://dummy:dummy@ep-green-glitter-bct9khsa.c-16.us-east-1.aws.neon.tech/flipform_staging?sslmode=require',VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-cessao-staging-abc123-agenciarhodes-2076s-projects.vercel.app',
    CESSAO_CONFIG_STAGING_TENANT_ID:'77d013d1-d7f2-4ee8-b311-d6efed740002',CESSAO_CONFIG_STAGING_ENABLED:'1',CESSAO_OPERATION_PERIMETER_ENABLED:'1',CESSAO_OPERATION_READ_ENABLED:'1',CESSAO_STAGING_HTTP_QUARANTINE:'1'};
  const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    Object.assign(process.env,env);
    for(const [path,method] of [['/api/webhooks/whatsapp','POST'],['/api/v1/leads','GET'],['/api/cron','GET'],['/dashboard','GET'],['/api/operation-access/staging/read','POST']]){
      const response=await middleware(new NextRequest('https://'+env.VERCEL_URL+path,{method}));
      assert.equal(response.status,403);
      assert.equal(response.headers.get('cache-control'),'no-store');
      assert.equal((await response.json()).code,'OPERATION_HTTP_QUARANTINE');
    }
    const allowed=await middleware(new NextRequest('https://'+env.VERCEL_URL+'/api/operation-access/staging/read?resource=pipelines'));
    assert.equal(allowed.headers.get('x-middleware-next'),'1');
    process.env.CESSAO_CONFIG_STAGING_TENANT_ID='';
    const denied=await middleware(new NextRequest('https://'+env.VERCEL_URL+'/api/operation-access/staging/read'));
    assert.equal(denied.status,403);
  }finally{
    for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  }
});
