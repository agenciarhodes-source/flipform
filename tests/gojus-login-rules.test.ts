import assert from 'node:assert/strict';
import test from 'node:test';
import {exactHttpsUrl,validatedLogin} from '../lib/gojus/login-rules';
const url='https://gojus.example.com/login';
test('only exact authorized https URL and exact password accepted',()=>{
  assert.deepEqual(validatedLogin({url,email:'robot@example.com',password:' space '},url),{url,email:'robot@example.com',password:' space '});
  for(const x of ['http://gojus.example.com/login','https://127.0.0.1/login','https://user:pass@gojus.example.com/login','https://gojus.example.com/login?x=1','https://gojus.example.com:444/login','https://x.internal/login'])assert.equal(exactHttpsUrl(x),null);
  assert.equal(validatedLogin({url:'https://other.example.com/login',email:'robot@example.com',password:'x'},url),null);
  assert.equal(validatedLogin({url,email:'robot@example.com',password:'\u0000'},url),null);
});

import {GOJUS_LOGIN_URL,personalAccountConfig,personalProductionConfig,personalAccountEntitlement,eligibleGoJusMember,personalAccountScope,personalVaultBinding,accountMutation,assignedGoJusMember,queryAccountScope,queryVaultBinding,queryAccountMutation} from '../lib/gojus/personal-account-rules';
const member={id:'membership-a',tenantId:'tenant-a',userId:'user-a',role:'agent',status:'active'};
const second={...member,id:'membership-b',userId:'user-b'};
test('personal credentials are scoped to the exact active attendant membership',()=>{
  const a=personalAccountScope('tenant-a',member);
  assert.equal(a.providerId,'gojus_browser');
  assert.equal(a.enabled,false);
  assert.notEqual(a.authMethod,personalAccountScope('tenant-a',second).authMethod);
  assert.notEqual(a.authMethod,personalAccountScope('tenant-a',{...member,id:'replacement-membership'}).authMethod);
  assert.notDeepEqual(personalVaultBinding('tenant-a',member,'same-connection'),personalVaultBinding('tenant-a',second,'same-connection'));
  for(const m of [{...member,status:'inactive'},{...member,role:'admin'},{...member,tenantId:'tenant-b'}]){
    assert.equal(eligibleGoJusMember('tenant-a',m),false);
    assert.throws(()=>personalAccountScope('tenant-a',m));
  }
});
test('individual management stays disabled unless isolated staging is explicitly configured',()=>{
  const env={VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-staging-test-agenciarhodes-2076s-projects.vercel.app',GOJUS_PERSONAL_ACCOUNTS_ENABLED:'1',FLIP_BROWSER_QA_ENABLED:'0',GOJUS_LOGIN_CONFIG_ENABLED:'0',GOJUS_LOGIN_TEST_ENABLED:'0',GOJUS_PILOT_FIXTURE_ENABLED:'0'};
  assert.equal(personalAccountConfig(env),true);
  assert.equal(personalAccountConfig({}),false);
  for(const patch of [{VERCEL_ENV:'preview'},{VERCEL_URL:'flipform.vercel.app'},{GOJUS_PERSONAL_ACCOUNTS_ENABLED:'0'},{GOJUS_LOGIN_CONFIG_ENABLED:'1'},{GOJUS_LOGIN_TEST_ENABLED:'1'},{FLIP_BROWSER_QA_ENABLED:'1'},{GOJUS_PILOT_FIXTURE_ENABLED:'1'}])assert.equal(personalAccountConfig({...env,...patch}),false);
});
test('credential mutations require an explicit membership, fixed URL and no extra fields',()=>{
  const input={action:'save',memberId:member.id,url:GOJUS_LOGIN_URL,email:'qa@example.invalid',password:' synthetic '};
  assert.equal(accountMutation(input)?.action,'save');
  assert.equal(accountMutation({...input,url:'https://other.example.invalid/login'}),null);
  assert.equal(accountMutation({...input,tenantId:'tenant-b'}),null);
  assert.equal(accountMutation({...input,memberId:''}),null);
  assert.equal(accountMutation({action:'test',memberId:member.id}),null);
  assert.deepEqual(accountMutation({action:'remove',memberId:member.id}),{action:'remove',memberId:member.id});
});
test('future operations refuse missing, inactive, foreign or contradictory assignees',()=>{
  const lead={tenantId:'tenant-a',assignedTo:member.userId};
  const conversation={...lead};
  assert.equal(assignedGoJusMember('tenant-a',lead,conversation,member),member.id);
  assert.equal(assignedGoJusMember('tenant-a',lead,{...conversation,assignedTo:null},member),member.id);
  assert.equal(assignedGoJusMember('tenant-a',lead,conversation,second),null);
  assert.equal(assignedGoJusMember('tenant-a',lead,conversation,null),null);
  assert.equal(assignedGoJusMember('tenant-a',lead,conversation,{...member,status:'inactive'}),null);
  assert.equal(assignedGoJusMember('tenant-a',{...lead,assignedTo:null},conversation,member),null);
  assert.equal(assignedGoJusMember('tenant-a',lead,{...conversation,assignedTo:second.userId},member),null);
  assert.equal(assignedGoJusMember('tenant-a',{...lead,tenantId:'tenant-b'},conversation,member),null);
});

test('production is OFF by default and only one explicitly configured tenant can manage credentials',()=>{
  const tenant='12345678-1234-1234-1234-123456789abc';
  const env={VERCEL:'1',VERCEL_ENV:'production',VERCEL_URL:'flipform-test-agenciarhodes-2076s-projects.vercel.app',GOJUS_PERSONAL_ACCOUNTS_PRODUCTION_ENABLED:'1',GOJUS_PERSONAL_ACCOUNTS_PRODUCTION_TENANT_ID:tenant,FLIP_BROWSER_QA_ENABLED:'0',GOJUS_LOGIN_CONFIG_ENABLED:'0',GOJUS_LOGIN_TEST_ENABLED:'0',GOJUS_PILOT_FIXTURE_ENABLED:'0'};
  assert.equal(personalProductionConfig(env,tenant),true);
  assert.equal(personalAccountEntitlement(env,tenant),'gojus_personal_accounts');
  assert.equal(personalAccountEntitlement(env,'other'),null);
  assert.equal(personalAccountEntitlement({},tenant),null);
  for(const patch of [{VERCEL_ENV:'preview'},{VERCEL_URL:'flipform-staging-test-agenciarhodes-2076s-projects.vercel.app'},{GOJUS_PERSONAL_ACCOUNTS_PRODUCTION_TENANT_ID:'*'},{GOJUS_PERSONAL_ACCOUNTS_PRODUCTION_ENABLED:'0'},{GOJUS_PERSONAL_ACCOUNTS_ENABLED:'1'},{GOJUS_LOGIN_CONFIG_ENABLED:'1'},{GOJUS_LOGIN_TEST_ENABLED:'1'},{FLIP_BROWSER_QA_ENABLED:'1'},{GOJUS_PILOT_FIXTURE_ENABLED:'1'}]){
    assert.equal(personalAccountEntitlement({...env,...patch},tenant),null);
  }
});

test('shared AI consultation credential is tenant-bound and cannot be selected as a salesperson',()=>{
  const scope=queryAccountScope('tenant-a');
  assert.equal(scope.enabled,false);
  assert.notEqual(scope.authMethod,personalAccountScope('tenant-a',member).authMethod);
  assert.notEqual(scope.authMethod,'browser_login');
  assert.notDeepEqual(queryVaultBinding('tenant-a','same'),personalVaultBinding('tenant-a',member,'same'));
  assert.notDeepEqual(queryVaultBinding('tenant-a','same'),queryVaultBinding('tenant-b','same'));
  assert.throws(()=>queryAccountScope(''));
  const input={action:'save',scope:'ai_query',url:GOJUS_LOGIN_URL,email:'qa@example.invalid',password:'synthetic'};
  assert.equal(queryAccountMutation(input)?.action,'save');
  assert.equal(accountMutation(input),null);
  for(const patch of [{action:'launch'},{action:'test'},{memberId:member.id},{tenantId:'tenant-b'},{scope:'global'},{url:'https://other.example.invalid/login'}])assert.equal(queryAccountMutation({...input,...patch}),null);
  assert.deepEqual(queryAccountMutation({action:'remove',scope:'ai_query'}),{action:'remove'});
});
