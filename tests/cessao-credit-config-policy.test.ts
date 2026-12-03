import test from 'node:test';
import assert from 'node:assert/strict';
import { stagingConfigAllowed, parseConfigMutation, connectionWhere, CESSAO_PROVIDER } from '../lib/cessao-credit/config-policy';
const tenant='12345678-1234-1234-1234-123456789abc';
const key='fjc_'+'a'.repeat(12)+'_'+'b'.repeat(64);
const env={VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-staging-abc123-agenciarhodes-2076s-projects.vercel.app',CESSAO_CONFIG_STAGING_ENABLED:'1',CESSAO_CONFIG_STAGING_TENANT_ID:tenant};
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
