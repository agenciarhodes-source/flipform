import {createHash,createPublicKey,randomBytes,sign,verify} from 'node:crypto';
import {createQueryRecipient,queryEnvelopeBinding} from './query-login-envelope.mjs';

// Offline identity protocol. Hosts are pinned by server configuration, not derived from requests.
// Actual Vercel Trusted Sources/OIDC admission must be added at the network boundary.
const suffix='-agenciarhodes-2076s-projects.vercel.app';
const host=(v,p)=>typeof v==='string'&&v.endsWith(suffix)&&new RegExp('^'+p+'-[a-z0-9]+$').test(v.slice(0,-suffix.length))&&!v.slice(0,-suffix.length).endsWith('-staging');
const keys=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===k;
const id=/^[A-Za-z0-9_-]{1,128}$/;
const hex32=/^[a-f0-9]{32}$/;
const hex64=/^[a-f0-9]{64}$/;
const deny=()=>Error('Query worker identity unavailable');
function decode(v,n){
  if(typeof v!=='string'||v.length!==Math.ceil(n*4/3)||!/^[A-Za-z0-9_-]+$/.test(v))throw deny();
  const b=Buffer.from(v,'base64url');
  if(b.length!==n||b.toString('base64url')!==v)throw deny();
  return b;
}
function pub(v,kind){
  const der=decode(v,44),k=createPublicKey({key:der,format:'der',type:'spki'});
  if(k.asymmetricKeyType!==kind||!k.export({format:'der',type:'spki'}).equals(der))throw deny();
  return k;
}
const publicDer=k=>(k.type==='private'?createPublicKey(k):k).export({format:'der',type:'spki'});
function different(a,b){
  if(a.asymmetricKeyType!=='ed25519'||b.asymmetricKeyType!=='ed25519'||publicDer(a).equals(publicDer(b)))throw deny();
}
function scopeFields(s,now){
  if(!keys(s,'actorId,credentialId,credentialVersion,expiresAtMs,issuedAtMs,operation,runId,tenantId')||
    s.operation!=='ai_query_login'||typeof s.runId!=='string'||!hex32.test(s.runId)||
    ![s.actorId,s.tenantId,s.credentialId].every(v=>typeof v==='string'&&id.test(v))||
    typeof s.credentialVersion!=='string'||!hex64.test(s.credentialVersion)||
    ![s.issuedAtMs,s.expiresAtMs,now].every(Number.isSafeInteger)||s.issuedAtMs<=0||s.issuedAtMs>now||s.expiresAtMs<=now||s.expiresAtMs-s.issuedAtMs!==20_000)throw deny();
  return [s.operation,s.runId,s.tenantId,s.actorId,s.credentialId,s.credentialVersion,s.issuedAtMs,s.expiresAtMs];
}
function challengeBytes(c,now){
  if(!keys(c,'issuerHost,nonce,scope,workerHost')||!host(c.issuerHost,'flipform')||!host(c.workerHost,'flip-browser')||
    typeof c.nonce!=='string'||!hex32.test(c.nonce))throw deny();
  return Buffer.from(JSON.stringify(['gojus-query-identity:v1','issuer-challenge',c.issuerHost,c.workerHost,c.nonce,...scopeFields(c.scope,now)]));
}
function challengeValid(c,signature,issuerKey,now){
  return issuerKey.type==='public'&&issuerKey.asymmetricKeyType==='ed25519'&&verify(null,challengeBytes(c,now),issuerKey,decode(signature,64));
}
function registrationBytes(c,signature,recipient,now){
  pub(recipient,'x25519');
  return Buffer.from(JSON.stringify(['gojus-query-identity:v1','worker-registration',challengeBytes(c,now).toString('base64url'),signature,recipient]));
}
export function createQueryWorkerChallenge({scope,issuerHost,workerHost,signingKey,now=Date.now()}){
  if(signingKey.type!=='private'||signingKey.asymmetricKeyType!=='ed25519')throw deny();
  const challenge={scope:{...scope},issuerHost,workerHost,nonce:randomBytes(16).toString('hex')};
  return {challenge,issuerSignature:sign(null,challengeBytes(challenge,now),signingKey).toString('base64url')};
}
// Generates the recipient inside the worker; never signs an externally supplied X25519 key.
export function registerQueryWorker({request,issuerHost,workerHost,issuerKey,workerSigningKey,clock=Date.now}){
  const now=clock();
  if(!keys(request,'challenge,issuerSignature')||workerSigningKey.type!=='private')throw deny();
  different(issuerKey,workerSigningKey);
  const {challenge:c,issuerSignature}=request;
  if(c.issuerHost!==issuerHost||c.workerHost!==workerHost||!challengeValid(c,issuerSignature,issuerKey,now))throw deny();
  const recipient=createQueryRecipient({scope:c.scope,verificationKey:issuerKey,clock});
  const recipientPublicKey=recipient.recipientPublicKey;
  const workerSignature=sign(null,registrationBytes(c,issuerSignature,recipientPublicKey,now),workerSigningKey).toString('base64url');
  return {recipient,registration:{challenge:c,issuerSignature,recipientPublicKey,workerSignature}};
}
// Verifies pinned distinct identities, exact host pair and scope; returns only authenticated recipient.
export function verifyQueryWorkerRegistration({registration,scope,issuerHost,workerHost,issuerKey,workerPublicKey,now=Date.now()}){
  try{
    if(!keys(registration,'challenge,issuerSignature,recipientPublicKey,workerSignature'))return null;
    const workerKey=pub(workerPublicKey,'ed25519');
    different(issuerKey,workerKey);
    const {challenge:c,issuerSignature,recipientPublicKey,workerSignature}=registration;
    if(c.issuerHost!==issuerHost||c.workerHost!==workerHost||JSON.stringify(scopeFields(c.scope,now))!==JSON.stringify(scopeFields(scope,now))||
       !challengeValid(c,issuerSignature,issuerKey,now))return null;
    if(!verify(null,registrationBytes(c,issuerSignature,recipientPublicKey,now),workerKey,decode(workerSignature,64)))return null;
    return recipientPublicKey;
  }catch{return null;}
}


// Consume authorization is a distinct signed message, not a bearer or an unsigned boolean.
function consumeBytes(registration,binding,now){
  if(!keys(binding,'packetFingerprint,recipientFingerprint,scope')||
    ![binding.packetFingerprint,binding.recipientFingerprint].every(v=>typeof v==='string'&&hex64.test(v))||
    JSON.stringify(scopeFields(registration.challenge.scope,now))!==JSON.stringify(scopeFields(binding.scope,now))||
    createHash('sha256').update(decode(registration.recipientPublicKey,44)).digest('hex')!==binding.recipientFingerprint)throw deny();
  const r=registration;
  return Buffer.from(JSON.stringify(['gojus-query-identity:v1','consume',registrationBytes(r.challenge,r.issuerSignature,r.recipientPublicKey,now).toString('base64url'),r.workerSignature,binding.recipientFingerprint,binding.packetFingerprint]));
}
function receiptBytes(registration,binding,workerSignature,now){
  decode(workerSignature,64);
  return Buffer.from(JSON.stringify(['gojus-query-identity:v1','consumed',consumeBytes(registration,binding,now).toString('base64url'),workerSignature]));
}
export function signQueryConsume({registration,binding,workerSigningKey,now=Date.now()}){
  if(workerSigningKey.type!=='private'||workerSigningKey.asymmetricKeyType!=='ed25519')throw deny();
  return {binding,workerSignature:sign(null,consumeBytes(registration,binding,now),workerSigningKey).toString('base64url')};
}
export function verifyQueryConsume({registration,claim,scope,issuerHost,workerHost,issuerKey,workerPublicKey,now=Date.now()}){
  try{
    if(!keys(claim,'binding,workerSignature')||!verifyQueryWorkerRegistration({registration,scope,issuerHost,workerHost,issuerKey,workerPublicKey,now}))return false;
    return verify(null,consumeBytes(registration,claim.binding,now),pub(workerPublicKey,'ed25519'),decode(claim.workerSignature,64));
  }catch{return false;}
}
// Called only after the database commits successful one-use consumption.
export function signQueryConsumedReceipt({registration,claim,signingKey,now=Date.now()}){
  if(signingKey.type!=='private'||signingKey.asymmetricKeyType!=='ed25519')throw deny();
  return {signature:sign(null,receiptBytes(registration,claim.binding,claim.workerSignature,now),signingKey).toString('base64url')};
}
export function verifyQueryConsumedReceipt({registration,claim,receipt,issuerKey,now=Date.now()}){
  try{
    return keys(receipt,'signature')&&issuerKey.type==='public'&&issuerKey.asymmetricKeyType==='ed25519'&&
      verify(null,receiptBytes(registration,claim.binding,claim.workerSignature,now),issuerKey,decode(receipt.signature,64));
  }catch{return false;}
}
// Caller supplies an authenticated transport adapter, not a public URL or raw boolean.
// No external IO or Chromium is introduced by this module.
export async function openRegisteredQueryOnce({registered,packet,issuerKey,workerSigningKey,requestConsume,handle,clock=Date.now}){
  try{
    if(typeof requestConsume!=='function'||typeof handle!=='function')return false;
    const {recipient,registration}=registered;
    different(issuerKey,workerSigningKey);
    const expected=queryEnvelopeBinding(packet,clock());
    return await recipient.openOnce(packet,async binding=>{
      if(binding.recipientFingerprint!==expected.recipientFingerprint||binding.packetFingerprint!==expected.packetFingerprint)return false;
      const claim=signQueryConsume({registration,binding,workerSigningKey,now:clock()});
      const receipt=await requestConsume(registration,claim);
      return verifyQueryConsumedReceipt({registration,claim,receipt,issuerKey,now:clock()});
    },handle);
  }catch{return false;}
}
