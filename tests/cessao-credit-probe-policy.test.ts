import test from 'node:test';
import assert from 'node:assert/strict';
import {probeAllowed,probeResult} from '../lib/cessao-credit/probe-policy';
const tenant='12345678-1234-1234-1234-123456789abc';
const env={VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-staging-abc123-agenciarhodes-2076s-projects.vercel.app',CESSAO_CONFIG_STAGING_ENABLED:'1',CESSAO_CONFIG_STAGING_TENANT_ID:tenant,CESSAO_PROBE_STAGING_ENABLED:'1'};
test('probe has separate kill switch and exact staging tenant restriction',()=>{
  assert.equal(probeAllowed(env,tenant),true);
  for(const override of [{CESSAO_PROBE_STAGING_ENABLED:'0'},{CESSAO_CONFIG_STAGING_ENABLED:'0'},{PR629_BLOCK_EXTERNAL_EGRESS:'true'},{VERCEL_URL:'flipform-abc123-agenciarhodes-2076s-projects.vercel.app'},{VERCEL_ENV:'preview'}]){
    assert.equal(probeAllowed({...env,...override},tenant),false);
  }
  assert.equal(probeAllowed(env,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),false);
});
test('probe reports HTTP-only acceptance, not scopes or import permission',()=>{
  assert.equal(probeResult(200),'accepted_http');
  assert.equal(probeResult(401),'rejected');
  assert.equal(probeResult(403),'scope_denied');
  assert.equal(probeResult(429),'rate_limited');
  for(const status of [0,201,301,302,404,422,500,502,503,504])assert.equal(probeResult(status),'unavailable');
});
