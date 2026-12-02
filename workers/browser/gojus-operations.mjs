import {createHash,randomUUID} from 'node:crypto';

// Operational orchestration, NOT a live GoJus adapter. Only an explicitly
// synthetic driver is accepted until the real portal map and transport are verified.
const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):Array.isArray(value)?value.map(canonical):value;
const digest=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const fixtureCpf='00000000000';
const boundedId=(value,prefix)=>typeof value==='string'&&new RegExp('^'+prefix+'[0-9]{1,8}$').test(value);
const result=(state,extra={})=>({state,...extra});
const same=(a,b)=>digest(a)===digest(b);

export function createGoJusOperations(driver){
  if(driver?.mode!=='synthetic')throw Error('Live adapter not enabled');
  // In-memory and fixture-only. A production executor needs a durable,
  // tenant/case-scoped approval and atomic execution ledger.
  let pending=null;
  const attempted=new Set();
  const used=new Set();
  let busy=false;
  async function exclusive(fn){
    if(busy)return result('busy');
    busy=true;
    try{return await fn();}catch{return result('manual_required');}finally{busy=false;}
  }
  async function search(cpf){
    if(cpf!==fixtureCpf)return result('manual_required');
    const r=await driver.lookupClient(cpf);
    if(r?.complete!==true||!Array.isArray(r.matches))return result('manual_required');
    if(r.matches.length===0)return result('not_found');
    if(r.matches.length!==1||r.matches[0].cpf!==cpf||!boundedId(r.matches[0].clientId,'QA-C-'))return result('manual_required');
    return result('found',{clientId:r.matches[0].clientId});
  }
  async function inspectProcess(clientId,caseKey){
    const r=await driver.lookupProcess(clientId,caseKey);
    if(r?.complete!==true||!Array.isArray(r.matches))return result('manual_required');
    if(r.matches.length===0)return result('not_found');
    if(r.matches.length!==1||r.matches[0].clientId!==clientId||r.matches[0].caseKey!==caseKey||
      !boundedId(r.matches[0].processId,'QA-P-')||!['fixture_registered','fixture_in_progress','fixture_pending'].includes(r.matches[0].status))return result('manual_required');
    return result('found',{processId:r.matches[0].processId,status:r.matches[0].status});
  }
  function remember(kind,payload,observed){
    if(!same(payload,observed))return result('manual_required');
    const reviewId=randomUUID();
    pending={reviewId,kind,payload:structuredClone(payload),fingerprint:digest([kind,payload]),expiresAt:Date.now()+120000};
    return result('review_required',{reviewId,fingerprint:pending.fingerprint,kind});
  }
  function approved(kind,approval){
    const p=pending;
    if(!p||p.kind!==kind||!approval||approval.reviewId!==p.reviewId||
       approval.fingerprint!==p.fingerprint||approval.confirmed!==true||used.has(p.reviewId)||Date.now()>=p.expiresAt)return null;
    return p;
  }
  async function commit(kind,approval){
    const p=approved(kind,approval);
    if(!p)return result('approval_required');
    // A review is consumed even if revalidation fails. Never retry a write
    // automatically after an uncertain response, even with a new review.
    pending=null;used.add(p.reviewId);
    const key=kind==='registration'?'client:'+p.payload.cpf:'process:'+p.payload.clientId+':'+p.payload.caseKey;
    if(attempted.has(key))return result('reconciliation_required');
    if(kind==='process'){
      const client=await search(p.payload.cpf);
      if(client.state!=='found'||client.clientId!==p.payload.clientId)return result('manual_required');
    }
    const prior=kind==='registration'?await search(p.payload.cpf):await inspectProcess(p.payload.clientId,p.payload.caseKey);
    if(prior.state==='found')return result('already_exists',prior.clientId?{clientId:prior.clientId}:{processId:prior.processId});
    if(prior.state!=='not_found')return result('manual_required');
    // Restore the form after the lookup, then read back EVERY field and file.
    await driver.prepare(kind,p.payload);
    if(!same(p.payload,await driver.inspectPrepared(kind)))return result('manual_required');
    attempted.add(key);
    try{
      const receipt=await driver.submit(kind);
      if(kind==='registration'&&receipt?.confirmed===true&&boundedId(receipt.clientId,'QA-C-')){
        const check=await search(p.payload.cpf);
        if(check.state==='found'&&check.clientId===receipt.clientId){attempted.delete(key);return result('registered',{clientId:check.clientId});}
      }
      if(kind==='process'&&receipt?.confirmed===true&&boundedId(receipt.processId,'QA-P-')){
        const check=await inspectProcess(p.payload.clientId,p.payload.caseKey);
        if(check.state==='found'&&check.processId===receipt.processId){attempted.delete(key);return result('process_registered',{processId:check.processId,status:check.status});}
      }
    }catch{/* Submission may have succeeded; never retry. */}
    return result('reconciliation_required');
  }
  return Object.freeze({
    lookupClient:cpf=>exclusive(()=>search(cpf)),
    lookupProcess:(clientId,caseKey)=>exclusive(async()=>boundedId(clientId,'QA-C-')&&boundedId(caseKey,'QA-CASE-')?inspectProcess(clientId,caseKey):result('manual_required')),
    prepareRegistration:payload=>exclusive(async()=>{
      pending=null;
      if(payload?.cpf!==fixtureCpf||payload?.name!=='Pessoa fictícia QA'||payload?.pdfName!=='fixture.pdf'||
        !/^[a-f0-9]{64}$/.test(payload?.pdfSha256||'')||Object.keys(payload).sort().join(',')!=='benefit,caseSummary,city,cpf,isMinor,name,pdfName,pdfSha256,phone,state,whatsapp'||
        payload.benefit!=='Benefício fictício'||payload.caseSummary!=='Relato fictício QA'||payload.city!=='Cidade fictícia'||
        payload.state!=='PI'||payload.isMinor!==false||payload.phone!==''||payload.whatsapp!=='')return result('manual_required');
      if(attempted.has('client:'+payload.cpf))return result('reconciliation_required');
      const prior=await search(payload.cpf);
      if(prior.state==='found')return result('already_exists',{clientId:prior.clientId});
      if(prior.state!=='not_found')return result('manual_required');
      await driver.prepare('registration',payload);
      return remember('registration',payload,await driver.inspectPrepared('registration'));
    }),
    prepareProcess:payload=>exclusive(async()=>{
      pending=null;
      if(!payload||Object.keys(payload).sort().join(',')!=='caseKey,clientId,cpf,summary'||
        payload.cpf!==fixtureCpf||!boundedId(payload.clientId,'QA-C-')||!boundedId(payload.caseKey,'QA-CASE-')||payload.summary!=='Processo interno fictício QA')return result('manual_required');
      if(attempted.has('process:'+payload.clientId+':'+payload.caseKey))return result('reconciliation_required');
      const client=await search(payload.cpf);
      if(client.state!=='found'||client.clientId!==payload.clientId)return result('manual_required');
      const prior=await inspectProcess(payload.clientId,payload.caseKey);
      if(prior.state==='found')return result('already_exists',{processId:prior.processId});
      if(prior.state!=='not_found')return result('manual_required');
      await driver.prepare('process',payload);
      return remember('process',payload,await driver.inspectPrepared('process'));
    }),
    confirmRegistration:approval=>exclusive(()=>commit('registration',approval)),
    confirmProcess:approval=>exclusive(()=>commit('process',approval)),
  });
}
