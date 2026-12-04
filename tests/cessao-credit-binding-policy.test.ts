import test from 'node:test';
import assert from 'node:assert/strict';
import {bindingDraftAllowed,parseBindingDraft,eligibleDraftNumber,CESSAO_STAGES} from '../lib/cessao-credit/binding-policy';
const tenant='77d013d1-d7f2-4ee8-b311-d6efed740002';
const env={CESSAO_DEDICATED_STAGING:'1',DATABASE_URL:'postgresql://dummy:dummy@ep-green-glitter-bct9khsa-pooler.c-16.us-east-1.aws.neon.tech/flipform_staging?sslmode=require',DIRECT_URL:'postgresql://dummy:dummy@ep-green-glitter-bct9khsa.c-16.us-east-1.aws.neon.tech/flipform_staging?sslmode=require',VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-cessao-staging-abc123-agenciarhodes-2076s-projects.vercel.app',CESSAO_CONFIG_STAGING_ENABLED:'1',CESSAO_CONFIG_STAGING_TENANT_ID:tenant,CESSAO_BINDING_DRAFT_ENABLED:'1'};
test('draft only enabled on designated staging tenant',()=>{
  assert.equal(bindingDraftAllowed(env,tenant),true);
  assert.equal(bindingDraftAllowed({...env,CESSAO_BINDING_DRAFT_ENABLED:'0'},tenant),false);
  assert.equal(bindingDraftAllowed({...env,VERCEL_URL:'flipform-abc123-agenciarhodes-2076s-projects.vercel.app'},tenant),false);
  assert.equal(bindingDraftAllowed(env,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),false);
});
test('strict proposal and revision, no activation or caller tenant override',()=>{
  const input={action:'save',expectedRevision:0,membershipId:'member-a',whatsappConnectionId:'number-a'};
  assert.deepEqual(parseBindingDraft(input),input);
  for(const b of [{...input,enabled:true},{...input,tenantId:tenant},{...input,expectedRevision:-1},{...input,membershipId:''},{...input,pipelineId:'sales'},{action:'activate'},{action:'clear',expectedRevision:0}])assert.equal(parseBindingDraft(b),null);
  assert.deepEqual(parseBindingDraft({action:'clear',expectedRevision:1}),{action:'clear',expectedRevision:1});
});
test('legacy and used number ineligible; rejection never means won',()=>{
  assert.equal(eligibleDraftNumber('new','old',0),true);
  assert.equal(eligibleDraftNumber('old','old',0),false);
  assert.equal(eligibleDraftNumber('new','old',1),false);
  assert.equal(eligibleDraftNumber('new',null,0),false);
  assert.equal(CESSAO_STAGES.length,8);
  assert.equal(CESSAO_STAGES.find(s=>s.name==='Rejeitou proposta')?.outcome,'lost');
  assert.equal(CESSAO_STAGES.find(s=>s.name==='Contrato assinado')?.outcome,'won');
});
