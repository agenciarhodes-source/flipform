import test from 'node:test';
import assert from 'node:assert/strict';
import {createGoJusOperations} from '../workers/browser/gojus-operations.mjs';

const cpf='00000000000';
const registration={name:'Pessoa fictícia QA',cpf,phone:'',whatsapp:'',caseSummary:'Relato fictício QA',isMinor:false,benefit:'Benefício fictício',state:'PI',city:'Cidade fictícia',pdfName:'fixture.pdf',pdfSha256:'a'.repeat(64)};
const process={cpf,clientId:'QA-C-1',caseKey:'QA-CASE-1',summary:'Processo interno fictício QA'};
const approve=r=>({reviewId:r.reviewId,fingerprint:r.fingerprint,confirmed:true});
function fake(){
  let client=[],cases=[],form=null,writes=0;
  const control={ambiguous:false,incomplete:false,change:false,uncertain:false,lookupError:false};
  const driver={mode:'synthetic',
    lookupClient:async()=>{if(control.lookupError)throw Error('lookup');return {complete:!control.incomplete,matches:control.ambiguous?[{cpf,clientId:'QA-C-1'},{cpf,clientId:'QA-C-2'}]:client};},
    lookupProcess:async()=>({complete:!control.incomplete,matches:cases}),
    prepare:async(kind,p)=>{form=structuredClone(p);},
    inspectPrepared:async()=>control.change?{...form,summary:'altered'}:structuredClone(form),
    submit:async kind=>{
      writes++;
      if(kind==='registration'){client=[{cpf,clientId:'QA-C-1'}];if(control.uncertain)throw Error('lost response');return {confirmed:true,clientId:'QA-C-1'};}
      cases=[{clientId:'QA-C-1',caseKey:'QA-CASE-1',processId:'QA-P-1',status:'fixture_registered'}];
      return {confirmed:true,processId:'QA-P-1'};
    }};
  return {driver,control,writes:()=>writes,removeClient:()=>{client=[];}};
}

test('explicit approval, client lookup, registration, process registration, status and duplicate prevention',async()=>{
  const f=fake(),r=createGoJusOperations(f.driver);
  assert.equal((await r.lookupClient(cpf)).state,'not_found');
  const review=await r.prepareRegistration(registration);
  assert.equal(review.state,'review_required');
  assert.equal((await r.confirmRegistration(null)).state,'approval_required');
  assert.equal((await r.confirmRegistration({...approve(review),fingerprint:'wrong'})).state,'approval_required');
  assert.equal(f.writes(),0);
  assert.deepEqual(await r.confirmRegistration(approve(review)),{state:'registered',clientId:'QA-C-1'});
  assert.equal((await r.confirmRegistration(approve(review))).state,'approval_required');
  assert.equal((await r.prepareRegistration(registration)).state,'already_exists');
  const p=await r.prepareProcess(process);
  assert.equal(p.state,'review_required');
  assert.deepEqual(await r.confirmProcess(approve(p)),{state:'process_registered',processId:'QA-P-1',status:'fixture_registered'});
  assert.deepEqual(await r.lookupProcess('QA-C-1','QA-CASE-1'),{state:'found',processId:'QA-P-1',status:'fixture_registered'});
  assert.equal((await r.prepareProcess(process)).state,'already_exists');
  assert.equal(f.writes(),2);
});

test('ambiguous, incomplete, changed, foreign and unavailable inputs never submit',async()=>{
  const f=fake(),r=createGoJusOperations(f.driver);
  assert.throws(()=>createGoJusOperations({...f.driver,mode:'live'}));
  assert.equal((await r.lookupClient('11111111111')).state,'manual_required');
  assert.equal((await r.prepareRegistration({...registration,govPassword:'forbidden'})).state,'manual_required');
  f.control.ambiguous=true;
  assert.equal((await r.prepareRegistration(registration)).state,'manual_required');
  f.control.ambiguous=false;f.control.incomplete=true;
  assert.equal((await r.prepareRegistration(registration)).state,'manual_required');
  f.control.incomplete=false;f.control.lookupError=true;
  assert.equal((await r.prepareRegistration(registration)).state,'manual_required');
  f.control.lookupError=false;
  const review=await r.prepareRegistration(registration);
  f.control.change=true;
  assert.equal((await r.confirmRegistration(approve(review))).state,'manual_required');
  assert.equal(f.writes(),0);
});

test('uncertain write is reconciled and never automatically submitted again',async()=>{
  const f=fake(),r=createGoJusOperations(f.driver);
  const review=await r.prepareRegistration(registration);
  f.control.uncertain=true;
  assert.equal((await r.confirmRegistration(approve(review))).state,'reconciliation_required');
  assert.equal((await r.prepareRegistration(registration)).state,'reconciliation_required');
  assert.equal((await r.lookupClient(cpf)).state,'found');
  assert.equal(f.writes(),1);
});

test('process write revalidates the client before submission and consumes the review',async()=>{
  const f=fake(),r=createGoJusOperations(f.driver);
  const a=await r.prepareRegistration(registration);
  await r.confirmRegistration(approve(a));
  const p=await r.prepareProcess(process);
  f.removeClient();
  assert.equal((await r.confirmProcess(approve(p))).state,'manual_required');
  assert.equal((await r.confirmProcess(approve(p))).state,'approval_required');
  assert.equal(f.writes(),1);
});
