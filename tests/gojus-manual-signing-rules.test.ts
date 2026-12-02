import test from 'node:test';
import assert from 'node:assert/strict';
import {manualSigningTenantEnabled,safeSignerUrl,safeSigningPdfUrl,signingDocState,uploadBody,selectSigningBatch,releaseReady,signingBatchUsable,reviewedBatchApprovals} from '../lib/gojus/manual-signing-rules';
const hash='a'.repeat(64),other='b'.repeat(64);
const expected={batchId:'batch',conversationId:'case',checklistId:'thesis',revision:'revision',manifest:hash,templateIds:['contract','power']};
const draft=(id:string,templateId:string)=>({id,templateId,batchId:'batch',conversationId:'case',checklistId:'thesis',checklistRevision:'revision',sourceManifest:hash,situation:'adult',sha256:hash,templateSha256:other});
test('manual signing is off by default and enabled only for an exact tenant',()=>{
  assert.equal(manualSigningTenantEnabled('qa',{}),false);
  const env={GOJUS_MANUAL_SIGNING_ENABLED:'1',GOJUS_MANUAL_SIGNING_TENANT_ID:'qa'};
  assert.equal(manualSigningTenantEnabled('qa',env),true);
  assert.equal(manualSigningTenantEnabled('other',env),false);
});
test('batch includes exactly one artifact for every current model, no cross-case or signing-mode mixing',()=>{
  const a=draft('a','contract'),b=draft('b','power');
  assert.deepEqual(selectSigningBatch([b,a],expected),[a,b]);
  for(const rows of [[a],[a,a],[a,{...b,templateId:'contract'}],[a,{...b,conversationId:'other'}],[a,{...b,situation:'minor'}],[a,{...b,sourceManifest:other}],[a,{...b,checklistRevision:'older'}],[a,{...b,batchId:'other'}]]){
    assert.equal(selectSigningBatch(rows,expected),null);
  }
});
test('release requires all exact PDF hashes and review statuses',()=>{
  const row={status:'gojus_review',originalHash:hash,approvedHash:hash};
  assert.equal(releaseReady([row,row]),true);
  assert.equal(releaseReady([]),false);
  assert.equal(releaseReady([row,{...row,approvedHash:other}]),false);
  assert.equal(releaseReady([row,{...row,status:'gojus_prepared'}]),false);
});
test('provider requests do not schedule any automatic customer notification',()=>{
  const body=uploadBody({id:'doc-qa',name:'QA.docx',signer:'Pessoa fictícia QA',base64:'Zml4dHVyZQ=='});
  assert.equal(body.external_id,'doc-qa');assert.equal(body.disable_signer_emails,true);
  assert.equal(body.signers[0]!.send_automatic_email,false);
  assert.equal(body.signers[0]!.send_automatic_whatsapp,false);
  assert.equal(body.signers[0]!.send_automatic_whatsapp_signed_file,false);
  assert.equal('phone_number' in body.signers[0]!,false);
});
test('provider state is bound to token, external ID and exactly one signer; external URLs are rejected',()=>{
  const url='https://app.zapsign.com.br/verificar/signer-qa-123';
  const pdf='https://zapsign.s3.amazonaws.com/pdf/qa.pdf?signature=test';
  const body={token:'document-qa-123',external_id:'draft-qa',status:'signed',signers:[{name:'Pessoa fictícia QA',status:'signed',sign_url:url}],original_file:pdf,signed_file:pdf};
  assert.equal(signingDocState(body,'draft-qa',body.token)?.status,'signed');
  assert.equal(signingDocState(body,'other',body.token),null);
  assert.equal(signingDocState({...body,signers:[...body.signers,...body.signers]},'draft-qa',body.token),null);
  assert.equal(signingDocState({...body,signers:[{...body.signers[0],status:'new'}]},'draft-qa',body.token)?.status,'unknown');
  assert.equal(safeSignerUrl('https://app.zapsign.com.br.evil.invalid/verificar/signer-qa-123'),null);
  assert.equal(safeSignerUrl('https://user@app.zapsign.com.br/verificar/signer-qa-123'),null);
  assert.equal(safeSigningPdfUrl('http://zapsign.s3.amazonaws.com/pdf/qa.pdf'),null);
  assert.equal(safeSigningPdfUrl('https://127.0.0.1/qa.pdf'),null);
  assert.equal(safeSigningPdfUrl(pdf),pdf);
});

test('expired Word blocks new provider creation but not a complete persisted batch review or send',()=>{
  const now=Date.parse('2026-12-02T12:00:00Z');
  const rows=[{id:'a',expiresAt:'2026-12-01T12:00:00Z'},{id:'b',expiresAt:'2026-12-01T12:00:00Z'}];
  assert.equal(signingBatchUsable(rows,'prepare',[],now),false);
  assert.equal(signingBatchUsable(rows,'existing',['a','b'],now),true);
  assert.equal(signingBatchUsable(rows,'existing',['a'],now),false);
  assert.equal(signingBatchUsable(rows,'existing',['a','a'],now),false);
  assert.equal(signingBatchUsable(rows,'existing',['a','other'],now),false);
  assert.equal(signingBatchUsable(rows.map(r=>({...r,expiresAt:'2026-12-03T12:00:00Z'})),'prepare',[],now),true);
});
test('review UI builds approvals from persistent batch IDs without temporary Word files',()=>{
  const a={id:'a',status:'gojus_review',originalHash:hash,originalId:'pdf-a'};
  const b={id:'b',status:'gojus_review',originalHash:other,originalId:'pdf-b'};
  const checked={a:hash,b:other};
  assert.deepEqual(reviewedBatchApprovals(['a','b'],[b,a],checked),[{draftId:'a',hash},{draftId:'b',hash:other}]);
  assert.equal(reviewedBatchApprovals(['a','b'],[a],checked),null);
  assert.equal(reviewedBatchApprovals(['a','b'],[a,{...b,originalId:null}],checked),null);
  assert.equal(reviewedBatchApprovals(['a','b'],[a,b],{a:hash,b:hash}),null);
});
