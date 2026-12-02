import test from 'node:test';
import assert from 'node:assert/strict';
import {extractedSchema,reviewExtraction,residenceUF,validBirth,type Extracted} from '../lib/gojus/contract-extraction-rules';
const e=(value:string,page=1)=>({value,page});
const fixture=():Extracted=>({identity:{recognized:true,name:e('Pessoa Fictícia QA'),cpf:e('529.982.247-25'),rg:e('1234567'),birth:e('29/02/2000'),nationality:null,civilStatus:null,profession:null},address:{recognized:true,holder:e('PESSOA FICTICIA QA'),city:e('Cidade QA'),state:e('Piauí'),street:e('Rua QA, 10',2),district:e('Bairro QA'),cep:e('64000-000')}});
const context={leadName:'Pessoa Fictícia QA',storedCpf:'52998224725',identityId:'id-qa',addressId:'address-qa',required:['NOME COMPLETO','RG','DATA DE NASCIMENTO','CIDADE','ESTADO','ENDERECO','BAIRRO','CEP','PROFISSAO'],now:new Date('2026-12-02T00:00:00Z')};
test('identity and residence fields have document/page provenance, UF is normalized',()=>{
  const r=reviewExtraction(fixture(),context);
  assert.equal(r.cpfStatus,'match');assert.equal(r.cpfCandidate,null);
  assert.deepEqual(r.fields['RG'],{value:'1234567',page:1,attachmentId:'id-qa'});
  assert.deepEqual(r.fields['ENDERECO'],{value:'Rua QA, 10',page:2,attachmentId:'address-qa'});
  assert.equal(r.fields['ESTADO']?.value,'PI');assert.equal(r.fields['PROFISSAO'],undefined);
  assert.equal(r.fields['NACIONALIDADE'],undefined);
});
test('CPF mismatch, unrelated identity and third-party residence are never autofilled',()=>{
  const f=fixture();
  const mismatch=reviewExtraction(f,{...context,storedCpf:'11144477735'});
  assert.equal(mismatch.cpfStatus,'conflict');assert.deepEqual(mismatch.fields,{});
  const foreign=reviewExtraction(f,{...context,storedCpf:null,leadName:'Outra Pessoa QA'});
  assert.deepEqual(foreign.fields,{});assert.equal(foreign.cpfCandidate,null);
  f.address.holder=e('Outra Pessoa QA');
  const r=reviewExtraction(f,context);
  assert.equal(r.fields['NOME COMPLETO']?.value,'Pessoa Fictícia QA');
  assert.equal(r.fields['CIDADE'],undefined);assert.equal(r.fields['ESTADO'],undefined);
  assert.ok(r.warnings.length);
});
test('missing CPF is reviewed without overwriting the protected registry',()=>{
  const r=reviewExtraction(fixture(),{...context,storedCpf:null});
  assert.equal(r.cpfStatus,'unregistered');assert.equal(r.cpfCandidate,'529.982.247-25');
  const f=fixture();f.identity.cpf=e('000.000.000-00');
  assert.equal(reviewExtraction(f,context).cpfStatus,'missing');
});
test('strict structured extraction rejects extra fields and invalid pages; invalid dates and UF are not suggested',()=>{
  assert.equal(extractedSchema.safeParse({...fixture(),password:'not allowed'}).success,false);
  const f=fixture();f.identity.birth=e('31/02/2000');f.address.state=e('não informado');
  assert.equal(reviewExtraction(f,context).fields['DATA DE NASCIMENTO'],undefined);
  assert.equal(reviewExtraction(f,context).fields['ESTADO'],undefined);
  assert.equal(validBirth('29/02/2001',context.now),null);
  assert.equal(validBirth('01/01/2030',context.now),null);
  assert.equal(residenceUF('São Paulo'),'SP');
  f.identity.rg=e('123',0);assert.equal(extractedSchema.safeParse(f).success,false);
});
