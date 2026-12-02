import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewedBundleEnabled,validReviewedSources,finalReviewMatches,type ReviewedSource} from '../lib/gojus/final-bundle-rules';
import {GOJUS_INPUT_LIMIT} from '../lib/gojus/bundle-selection';
const a='a'.repeat(64),b='b'.repeat(64),c='c'.repeat(64);
const doc:ReviewedSource={id:'identity',objectKey:'tenants/qa/whatsapp/identity',mimeType:'image/png',sizeBytes:100,sha256:a,kind:'case'};
const signed:ReviewedSource={id:'contract',objectKey:'tenants/qa/contracts/contract',mimeType:'application/pdf',sizeBytes:200,sha256:b,kind:'signed'};
test('reviewed bundle is explicitly enabled for a single tenant and verified retention',()=>{
  const env={GOJUS_MANUAL_SIGNING_TENANT_ID:'qa',GOJUS_REVIEWED_BUNDLE_ENABLED:'1',GOJUS_FINAL_BUNDLE_RETENTION_VERIFIED:'1'};
  assert.equal(reviewedBundleEnabled('qa',env),true);
  assert.equal(reviewedBundleEnabled('other',env),false);
  assert.equal(reviewedBundleEnabled('qa',{}),false);
  assert.equal(reviewedBundleEnabled('qa',{...env,GOJUS_FINAL_BUNDLE_RETENTION_VERIFIED:'0'}),false);
});
test('only complete ordered case and signed sources in the authorized scope are allowed',()=>{
  assert.equal(validReviewedSources('qa',[doc,signed]),true);
  for(const files of [[doc],[signed],[signed,doc],[doc,{...signed,objectKey:'tenants/other/contracts/contract'}],[doc,{...signed,mimeType:'image/png'}],[doc,{...signed,sha256:a}],[doc,{...signed,sha256:'invalid'}],[doc,{...signed,sizeBytes:GOJUS_INPUT_LIMIT}],[doc,{...signed,id:'identity'}]]){
    assert.equal(validReviewedSources('qa',files),false);
  }
});
test('approval binds exact current artifact, source manifest and stored PDF bytes',()=>{
  const input={currentId:'version-a',requestedId:'version-a',currentHash:a,requestedHash:a,currentManifest:c,reviewedManifest:c,storedHash:a,size:100};
  assert.equal(finalReviewMatches(input),true);
  for(const patch of [{requestedId:'version-b'},{requestedHash:b},{storedHash:b},{currentManifest:b},{size:0}]){
    assert.equal(finalReviewMatches({...input,...patch}),false);
  }
});
