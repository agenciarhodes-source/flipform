import test from 'node:test';
import assert from 'node:assert/strict';
import { stagingConfigAllowed, parseConfigMutation, connectionWhere, CESSAO_PROVIDER } from '../lib/cessao-credit/config-policy';
const tenant='77d013d1-d7f2-4ee8-b311-d6efed740002';
const key='fjc_'+'a'.repeat(12)+'_'+'b'.repeat(64);
const env={CESSAO_DEDICATED_STAGING:'1',DATABASE_URL:'postgresql://dummy:dummy@ep-green-glitter-bct9khsa-pooler.c-16.us-east-1.aws.neon.tech/flipform_staging?sslmode=require',DIRECT_URL:'postgresql://dummy:dummy@ep-green-glitter-bct9khsa.c-16.us-east-1.aws.neon.tech/flipform_staging?sslmode=require',VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-cessao-staging-abc123-agenciarhodes-2076s-projects.vercel.app',CESSAO_CONFIG_STAGING_ENABLED:'1',CESSAO_CONFIG_STAGING_TENANT_ID:tenant};
test('credential management requires exact staging deployment and approved tenant',()=>{
  assert.equal(stagingConfigAllowed(env,tenant),true);
  assert.equal(stagingConfigAllowed({...env,VERCEL_URL:'flipform-abc123-agenciarhodes-2076s-projects.vercel.app'},tenant),false);
  assert.equal(stagingConfigAllowed({...env,CESSAO_CONFIG_STAGING_ENABLED:'0'},tenant),false);
  assert.equal(stagingConfigAllowed({...env,VERCEL_ENV:'preview'},tenant),false);
  assert.equal(stagingConfigAllowed(env,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),false);
});
test('mutation accepts only key or local removal, never activation, URL, or tenant override',()=>{
  assert.deepEqual(parseConfigMutation({action:'save',key}),{action:'save',key});
  assert.deepEqual(parseConfigMutation({action:'remove'}),{action:'remove'});
  for(const input of [{action:'save',key,enabled:true},{action:'save',key,tenantId:tenant},{action:'save',key,url:'https://other.invalid'},{action:'activate'},{action:'save',key:'bad'},null])assert.equal(parseConfigMutation(input),null);
  assert.equal(connectionWhere(tenant).enabled,false);
  assert.equal(connectionWhere(tenant).providerId,CESSAO_PROVIDER);
});

test('dedicated database and deployment guard deny wrong hosts and missing settings',async()=>{
  const {dedicatedCessaoHttpAllowed,dedicatedCessaoDatabaseAllowed}=await import('../lib/cessao-credit/staging-target');
  assert.equal(dedicatedCessaoHttpAllowed(env),true);
  for(const override of [
    {DATABASE_URL:undefined},{DIRECT_URL:undefined},{DATABASE_URL:env.DIRECT_URL},{DIRECT_URL:env.DATABASE_URL},
    {DATABASE_URL:env.DATABASE_URL.replace('ep-green-glitter-bct9khsa','ep-other')},
    {DIRECT_URL:env.DIRECT_URL.replace('flipform_staging','neondb')},
    {DIRECT_URL:env.DIRECT_URL.replace('sslmode=require','sslmode=disable')},
    {DATABASE_URL:env.DATABASE_URL+'&host=other.invalid'},
    {CESSAO_DEDICATED_STAGING:'0'},{VERCEL_ENV:'preview'},
    {VERCEL_URL:'flipform-staging-abc123-agenciarhodes-2076s-projects.vercel.app'},
  ]){
    assert.equal(stagingConfigAllowed({...env,...override},tenant),false);
    assert.equal(dedicatedCessaoHttpAllowed({...env,...override}),false);
  }
  assert.equal(dedicatedCessaoDatabaseAllowed({...env,DIRECT_URL:env.DIRECT_URL+'&channel_binding=require'}),true);
  assert.equal(dedicatedCessaoHttpAllowed({VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-staging-abc123-agenciarhodes-2076s-projects.vercel.app'}),true);
});

test('hosted diagnostic is temporary, exact-path, isolated, and never relaxes other routes',async()=>{
  const {hostedDiagnosticAllowed,CESSAO_HOSTED_DIAGNOSTIC}=await import('../lib/cessao-credit/hosted-diagnostic-policy');
  const {stagingHttpRequestPermitted}=await import('../lib/operation-access/staging-perimeter');
  const now=Date.now();
  const diagnostic={...env,CESSAO_STAGING_HTTP_QUARANTINE:'1',PR629_BLOCK_EXTERNAL_EGRESS:'true',
    CESSAO_DIAGNOSTIC_ENABLED:'1',CESSAO_DIAGNOSTIC_TOKEN_SHA256:'a'.repeat(64),
    CESSAO_DIAGNOSTIC_EXPIRES_AT:new Date(now+30*60*1000).toISOString()};
  assert.equal(hostedDiagnosticAllowed(diagnostic,now),true);
  assert.equal(stagingHttpRequestPermitted(diagnostic,'GET',CESSAO_HOSTED_DIAGNOSTIC),true);
  for(const [method,path] of [['POST',CESSAO_HOSTED_DIAGNOSTIC],['GET',CESSAO_HOSTED_DIAGNOSTIC+'/'],['GET','/login'],['POST','/api/auth/login'],['GET','/api/cron']]){
    assert.equal(stagingHttpRequestPermitted(diagnostic,method!,path!),false);
  }
  for(const override of [{CESSAO_DIAGNOSTIC_ENABLED:'0'},{CESSAO_DIAGNOSTIC_TOKEN_SHA256:'bad'},{CESSAO_DIAGNOSTIC_EXPIRES_AT:new Date(now-1000).toISOString()},{CESSAO_DIAGNOSTIC_EXPIRES_AT:new Date(now+2*60*60*1000).toISOString()},{PR629_BLOCK_EXTERNAL_EGRESS:'false'},{CESSAO_STAGING_HTTP_QUARANTINE:'0'},{VERCEL_ENV:'preview'},{VERCEL_URL:'flipform-staging-abc123-agenciarhodes-2076s-projects.vercel.app'},{DATABASE_URL:env.DIRECT_URL}]){
    assert.equal(hostedDiagnosticAllowed({...diagnostic,...override},now),false);
    assert.equal(stagingHttpRequestPermitted({...diagnostic,...override},'GET',CESSAO_HOSTED_DIAGNOSTIC),false);
  }
});

test('configuration mode admits only the native login, MFA and Cessao configuration surfaces',async()=>{
  const {stagingConfigUiAllowed}=await import('../lib/cessao-credit/config-policy');
  const {stagingHttpRequestPermitted,stagingOperationApiPermitted}=await import('../lib/operation-access/staging-perimeter');
  const {probeAllowed}=await import('../lib/cessao-credit/probe-policy');
  const config={...env,CESSAO_STAGING_HTTP_QUARANTINE:'1',CESSAO_OPERATION_PERIMETER_ENABLED:'1',
    PR629_BLOCK_EXTERNAL_EGRESS:'true',CESSAO_PROBE_STAGING_ENABLED:'1'};
  const routes=[
    ['GET','/cessao-homologacao'],
    ['POST','/api/auth/login'],['POST','/api/auth/mfa/setup'],['POST','/api/auth/mfa/enable'],
    ['POST','/api/auth/mfa/verify'],['POST','/api/auth/logout'],
    ['GET','/api/integrations/cessao-credit/config'],['POST','/api/integrations/cessao-credit/config'],
    ['POST','/api/integrations/cessao-credit/test'],
  ];
  assert.equal(stagingConfigUiAllowed(config),true);
  for(const [method,path] of routes)assert.equal(stagingHttpRequestPermitted(config,method!,path!),true);
  for(const [method,path] of [
    ['GET','/'],['GET','/dashboard'],['GET','/integrations'],['GET','/login'],
    ['GET','/api/leads'],['POST','/api/leads'],['POST','/api/auth/complete-onboarding'],
    ['POST','/api/auth/mfa/disable'],['GET','/api/auth/me'],['POST','/api/webhooks/whatsapp/message'],
    ['POST','/api/cron/billing-status'],['POST','/api/integrations/cessao-credit/binding'],
    ['GET','/api/integrations/cessao-credit/test'],['DELETE','/api/integrations/cessao-credit/config'],
    ['GET','/cessao-homologacao/'],['POST','/api/integrations/cessao-credit/config/extra'],
    ['GET','/api/operation-access/staging/read'],
  ])assert.equal(stagingHttpRequestPermitted(config,method!,path!),false);
  assert.equal(stagingOperationApiPermitted(config,tenant,'GET','/api/integrations/cessao-credit/config'),true);
  assert.equal(stagingOperationApiPermitted(config,'wrong-tenant','GET','/api/integrations/cessao-credit/config'),false);
  assert.equal(stagingOperationApiPermitted(config,tenant,'GET','/api/leads'),false);
  assert.equal(probeAllowed(config,tenant),true);
  assert.equal(probeAllowed({...config,CESSAO_PROBE_STAGING_ENABLED:'0'},tenant),false);
  for(const change of [{CESSAO_OPERATION_PERIMETER_ENABLED:'0'},{CESSAO_CONFIG_STAGING_ENABLED:'0'},
    {CESSAO_CONFIG_STAGING_TENANT_ID:'wrong-tenant'},{CESSAO_STAGING_HTTP_QUARANTINE:'0'},
    {PR629_BLOCK_EXTERNAL_EGRESS:'false'},{VERCEL_ENV:'preview'},{DATABASE_URL:env.DIRECT_URL}]){
    assert.equal(stagingConfigUiAllowed({...config,...change}),false);
  }
  assert.equal(probeAllowed({...config,CESSAO_OPERATION_PERIMETER_ENABLED:'0'},tenant),false);
});
