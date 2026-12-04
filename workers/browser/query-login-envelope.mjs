import {createCipheriv,createDecipheriv,createHash,createPublicKey,diffieHellman,generateKeyPairSync,hkdfSync,randomBytes,sign,verify} from 'node:crypto';

// Offline building block only. No vault, environment, network, browser or runtime route.
// Do not use the staging HMAC key: signing identity is a separately provisioned Ed25519 key.
const DOMAIN='gojus-query-login-envelope:v1';
export const QUERY_ENVELOPE_TTL_MS=20_000;
export const QUERY_LOGIN_URL='https://sistema.gojus.com.br/user/login';
const id=/^[A-Za-z0-9_-]{1,128}$/;
const hex32=/^[a-f0-9]{32}$/;
const hex64=/^[a-f0-9]{64}$/;
const fields='actorId,credentialId,credentialVersion,expiresAtMs,issuedAtMs,operation,runId,tenantId';
const ownKeys=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const deny=()=>Error('GoJus query envelope unavailable');
function b64(value,min,max){
  if(typeof value!=='string'||value.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(value))throw deny();
  const b=Buffer.from(value,'base64url');
  if(b.length<min||b.length>max||b.toString('base64url')!==value)throw deny();
  return b;
}
function context(c,now){
  if(!ownKeys(c,fields)||c.operation!=='ai_query_login'||!hex32.test(c.runId??'')||
     ![c.tenantId,c.actorId,c.credentialId].every(v=>typeof v==='string'&&id.test(v))||
     typeof c.credentialVersion!=='string'||!hex64.test(c.credentialVersion)||
     ![c.issuedAtMs,c.expiresAtMs,now].every(Number.isSafeInteger)||
     c.issuedAtMs<=0||c.issuedAtMs>now||c.expiresAtMs<=now||c.expiresAtMs-c.issuedAtMs!==QUERY_ENVELOPE_TTL_MS)throw deny();
  return [c.operation,c.runId,c.tenantId,c.actorId,c.credentialId,c.credentialVersion,c.issuedAtMs,c.expiresAtMs];
}
function xpub(value){
  const der=b64(value,44,44),key=createPublicKey({key:der,format:'der',type:'spki'});
  if(key.asymmetricKeyType!=='x25519'||!key.export({format:'der',type:'spki'}).equals(der))throw deny();
  return key;
}
const publicString=key=>key.export({format:'der',type:'spki'}).toString('base64url');
const digest=value=>createHash('sha256').update(value).digest('hex');
function aad(c,recipient,sender,now){return Buffer.from(JSON.stringify([DOMAIN,...context(c,now),recipient,sender]));}
function derive(privateKey,publicKey,associated){
  const shared=diffieHellman({privateKey,publicKey});
  try{return Buffer.from(hkdfSync('sha256',shared,createHash('sha256').update(associated).digest(),Buffer.from(DOMAIN),32));}
  finally{shared.fill(0);}
}
function signedBytes(associated,p){
  return Buffer.from(JSON.stringify([DOMAIN,associated.toString('base64url'),p.iv,p.tag,p.ciphertext]));
}
// Shared fingerprint algorithm for issuer and receiver. It does not itself authorize a packet.
export function queryEnvelopeBinding(packet,now=Date.now()){
  if(!ownKeys(packet,'ciphertext,iv,recipientPublicKey,scope,senderPublicKey,signature,tag'))throw deny();
  xpub(packet.recipientPublicKey);xpub(packet.senderPublicKey);
  const associated=aad(packet.scope,packet.recipientPublicKey,packet.senderPublicKey,now);
  b64(packet.iv,12,12);b64(packet.tag,16,16);b64(packet.ciphertext,1,8192);
  const signature=b64(packet.signature,64,64);
  return Object.freeze({scope:Object.freeze({...packet.scope}),recipientFingerprint:digest(Buffer.from(packet.recipientPublicKey,'base64url')),packetFingerprint:digest(Buffer.concat([signedBytes(associated,packet),signature]))});
}
// The exact fixed destination is not accepted from the browser or an arbitrary URL parameter.
function validLogin(v){
  return ownKeys(v,'email,password')&&typeof v.email==='string'&&v.email.length<=254&&/^\S+@[^\s@]+\.[^\s@]+$/.test(v.email)&&
    typeof v.password==='string'&&v.password.length>=1&&v.password.length<=1024&&!/[\u0000-\u001f\u007f]/.test(v.password);
}
export function sealQueryEnvelope({scope,recipientPublicKey,signingKey,login,now=Date.now()}){
  if(signingKey?.type!=='private'||signingKey.asymmetricKeyType!=='ed25519'||!validLogin(login))throw deny();
  const recipient=xpub(recipientPublicKey),sender=generateKeyPairSync('x25519');
  const senderPublicKey=publicString(sender.publicKey);
  const associated=aad(scope,recipientPublicKey,senderPublicKey,now);
  const key=derive(sender.privateKey,recipient,associated),iv=randomBytes(12);
  let plain;
  try{
    plain=Buffer.from(JSON.stringify({email:login.email,password:login.password}));
    const cipher=createCipheriv('aes-256-gcm',key,iv,{authTagLength:16});cipher.setAAD(associated);
    const ciphertext=Buffer.concat([cipher.update(plain),cipher.final()]);
    const p={scope:{...scope},recipientPublicKey,senderPublicKey,iv:iv.toString('base64url'),tag:cipher.getAuthTag().toString('base64url'),ciphertext:ciphertext.toString('base64url')};
    return {...p,signature:sign(null,signedBytes(associated,p),signingKey).toString('base64url')};
  }finally{key.fill(0);plain?.fill(0);}
}

// One ephemeral recipient per operation. Production integration must pin the verification key,
// bind recipient registration to authenticated worker identity, and perform durable atomic consume
// AND live revocation/version checks before returning true. No in-memory authorization fallback.
export function createQueryRecipient({scope,verificationKey,clock=Date.now}){
  if(verificationKey?.type!=='public'||verificationKey.asymmetricKeyType!=='ed25519')throw deny();
  const expected=Object.freeze({...scope});
  context(expected,clock());
  let privateKey;
  const pair=generateKeyPairSync('x25519');privateKey=pair.privateKey;
  const recipientPublicKey=publicString(pair.publicKey);
  let attempted=false;
  return {recipientPublicKey,async openOnce(packet,consume,handle){
    let key,plain,ownedKey;
    try{
      if(attempted||!privateKey||typeof consume!=='function'||typeof handle!=='function'||
        !ownKeys(packet,'ciphertext,iv,recipientPublicKey,scope,senderPublicKey,signature,tag')||
        packet.recipientPublicKey!==recipientPublicKey)throw deny();
      const now=clock();
      if(JSON.stringify(context(packet.scope,now))!==JSON.stringify(context(expected,now)))throw deny();
      const sender=xpub(packet.senderPublicKey);
      const associated=aad(expected,recipientPublicKey,packet.senderPublicKey,now);
      const iv=b64(packet.iv,12,12),tag=b64(packet.tag,16,16),ciphertext=b64(packet.ciphertext,1,8192);
      const signed=signedBytes(associated,packet),signature=b64(packet.signature,64,64);
      if(!verify(null,signed,verificationKey,signature))throw deny();
      // Burn this key even if the durable consume fails or the downstream handler throws.
      attempted=true;ownedKey=privateKey;privateKey=undefined;
      const binding=queryEnvelopeBinding(packet,now);
      if(await consume(binding)!==true)throw deny();
      context(expected,clock()); // authorization delay must not extend ticket expiry
      key=derive(ownedKey,sender,associated);
      const decipher=createDecipheriv('aes-256-gcm',key,iv,{authTagLength:16});decipher.setAAD(associated);decipher.setAuthTag(tag);
      plain=Buffer.concat([decipher.update(ciphertext),decipher.final()]);
      if(!validLogin(JSON.parse(plain.toString('utf8'))))throw deny();
      // Callback is internal and trusted; it must not retain bytes, log or return credentials.
      // Do not propagate arbitrary callback returns/errors across the boundary.
      await handle(plain);
      return true;
    }catch{return false;}
    finally{key?.fill(0);plain?.fill(0);ownedKey=undefined;}
  }};
}
