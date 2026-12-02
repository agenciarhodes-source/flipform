import test from 'node:test';
import assert from 'node:assert/strict';
import {contractDraftPlan,draftValues,DRAFT_TTL_MS} from '../lib/gojus/contract-draft-rules';
const common={kind:'docx' as const,situation:'all' as const,known:['NOME','CPF','TESE'],unknown:[] as string[]};
const templates=[{...common,id:'rural',name:'Rural',checklistIds:['rural']},{...common,id:'urban',name:'Urbano',checklistIds:['urban']},{...common,id:'generic',name:'Genérico',checklistIds:[]},{...common,id:'minor',name:'Menor',checklistIds:['rural'],situation:'minor' as const}];
test('models are scoped to case and explicit signing situation without generic fallback',()=>{
  assert.deepEqual(contractDraftPlan(templates,'rural','adult').templates.map(t=>t.id),['rural']);
  assert.deepEqual(contractDraftPlan(templates,'rural','minor').templates.map(t=>t.id),['rural','minor']);
  assert.deepEqual(contractDraftPlan(templates,'urban','adult').templates.map(t=>t.id),['urban']);
  assert.equal(contractDraftPlan(templates,'consumer','adult').ready,false);
});
test('PDF, unknown or empty placeholders block the whole selected set',()=>{
  for(const patch of [{kind:'pdf' as const},{unknown:['UNKNOWN']},{known:[]},{known:['UNKNOWN']}]){
    assert.equal(contractDraftPlan([{...templates[0],...patch}], 'rural','adult').ready,false);
  }
});
test('all required values must be explicit, trusted CPF and thesis cannot be overwritten',()=>{
  const fields=['NOME COMPLETO','CPF','TESE'];
  const trusted={CPF:'000.000.000-00',TESE:'Tese QA'};
  assert.deepEqual(draftValues(fields,{'NOME COMPLETO':'Pessoa fictícia'},trusted),{'NOME COMPLETO':'Pessoa fictícia',...trusted});
  for(const values of [{},{'NOME COMPLETO':' '},{'NOME COMPLETO':'{{NOME}}'},{'NOME COMPLETO':'QA',CPF:'fake'},{'NOME COMPLETO':'QA',TESE:'outra'}]){
    assert.equal(draftValues(fields,values as Record<string,string>,trusted),null);
  }
  assert.equal(draftValues(fields,{'NOME COMPLETO':'QA'},{...trusted,CPF:null}),null);
  assert.ok(DRAFT_TTL_MS<24*60*60*1000);
});
