import {createCipheriv,createDecipheriv,createHmac,hkdfSync,randomBytes,timingSafeEqual} from 'node:crypto';

// Deliberately synthetic only: there is no API accepting real credentials or arbitrary plaintext.
const purpose='gojus-transport-fixture:v1';
export const TRANSPORT_TTL_MS=20_000;
export const TRANSPORT_WORKER_URL='https://flip-browser-staging.vercel.app/api/credential-transport-fixture';
export const TRANSPORT_CONSUME_PATH='/api/integrations/gojus/transport-fixture/consume';
const issuerHost=/^flipform-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/;
const workerHost=/^flip-browser-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/;
const hex32=/^[a-f0-9]{32}$/;
const hex64=/^[a-f0-9]{64}$/;
const bearer=/^[A-Za-z0-9_-]{32,256}$/;
const safeEqual=(a,b)=>{if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
const keys=(v,expected)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===expected;
const keyBytes=key=>Buffer.from(key,'hex');
const hmac=(key,domain,values)=>createHmac('sha256',keyBytes(key)).update(JSON.stringify([purpose,domain,...values])).digest('hex');
const meta=p=>[p.issuer,p.runId,p.issuedAtMs,p.expiresAtMs];
const aad=p=>Buffer.from(JSON.stringify([purpose,'envelope',...meta(p)]));
const encryptionKey=(key,p)=>Buffer.from(hkdfSync('sha256',keyBytes(key),Buffer.from(p.runId,'hex'),Buffer.from(purpose+':aes-gcm'),32));
const synthetic=p=>JSON.stringify({fixture:true,email:'fixture-'+p.runId+'@example.invalid',password:'synthetic-'+p.runId});
const validMeta=(p,now)=>typeof p.issuer==='string'&&issuerHost.test(p.issuer)&&typeof p.runId==='string'&&hex32.test(p.runId)&&Number.isSafeInteger(p.issuedAtMs)&&Number.isSafeInteger(p.expiresAtMs)&&Number.isSafeInteger(now)&&p.issuedAtMs>0&&p.issuedAtMs<=now&&p.expiresAtMs>now&&p.expiresAtMs-p.issuedAtMs===TRANSPORT_TTL_MS;
function b64(s,min,max){
  if(typeof s!=='string'||s.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(s))return null;
  const b=Buffer.from(s,'base64url');return b.length>=min&&b.length<=max&&b.toString('base64url')===s?b:null;
}
export function transportConfig(env,hostname,worker=false){
  const token=env.GOJUS_PILOT_WORKER_TOKEN||'',key=env.GOJUS_PILOT_CLAIM_KEY||'';
  const host=env.VERCEL_URL||'';
  if(env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||!(worker?workerHost:issuerHost).test(host)||
    (!worker&&hostname!==host)||env.GOJUS_TRANSPORT_FIXTURE_ENABLED!=='1'||
    env.FLIP_BROWSER_QA_ENABLED!=='0'||env.GOJUS_LOGIN_CONFIG_ENABLED!=='0'||env.GOJUS_LOGIN_TEST_ENABLED!=='0'||
    env.GOJUS_PILOT_FIXTURE_ENABLED!=='0'||!bearer.test(token)||!hex64.test(key)||token===key)return null;
  return {token,key,host};
}
export function transportBearer(config,header){
  return !!config&&typeof header==='string'&&header.length<=263&&safeEqual(header,'Bearer '+config.token);
}
export function issueTransportFixture(config,now=Date.now()){
  if(!config||!issuerHost.test(config.host)||!hex64.test(config.key)||!Number.isSafeInteger(now)||now<=0)throw Error('Unavailable');
  const p={issuer:config.host,runId:randomBytes(16).toString('hex'),issuedAtMs:now,expiresAtMs:now+TRANSPORT_TTL_MS};
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey(config.key,p),iv,{authTagLength:16});
  cipher.setAAD(aad(p));
  const data=Buffer.concat([cipher.update(synthetic(p),'utf8'),cipher.final()]);
  const packet={...p,iv:iv.toString('base64url'),tag:cipher.getAuthTag().toString('base64url'),ciphertext:data.toString('base64url')};
  return {...packet,signature:hmac(config.key,'packet',[...meta(packet),packet.iv,packet.tag,packet.ciphertext])};
}
export function validTransportPacket(config,p,now=Date.now()){
  return !!config&&keys(p,'ciphertext,expiresAtMs,issuedAtMs,issuer,iv,runId,signature,tag')&&validMeta(p,now)&&
    !!b64(p.iv,12,12)&&!!b64(p.tag,16,16)&&!!b64(p.ciphertext,1,512)&&typeof p.signature==='string'&&hex64.test(p.signature)&&
    safeEqual(p.signature,hmac(config.key,'packet',[...meta(p),p.iv,p.tag,p.ciphertext]));
}
export function verifyTransportFixture(config,p,now=Date.now()){
  if(!validTransportPacket(config,p,now))return false;
  try{
    const decipher=createDecipheriv('aes-256-gcm',encryptionKey(config.key,p),Buffer.from(p.iv,'base64url'),{authTagLength:16});
    decipher.setAAD(aad(p));decipher.setAuthTag(Buffer.from(p.tag,'base64url'));
    const plaintext=Buffer.concat([decipher.update(Buffer.from(p.ciphertext,'base64url')),decipher.final()]);
    try{return safeEqual(plaintext.toString('utf8'),synthetic(p));}finally{plaintext.fill(0);}
  }catch{return false;}
}
export function makeConsumeClaim(config,p,now=Date.now()){
  if(!validTransportPacket(config,p,now))throw Error('Unavailable');
  const c={issuer:p.issuer,runId:p.runId,issuedAtMs:p.issuedAtMs,expiresAtMs:p.expiresAtMs,packetSignature:p.signature};
  return {...c,signature:hmac(config.key,'consume',[...meta(c),c.packetSignature])};
}
export function validConsumeClaim(config,c,now=Date.now()){
  return !!config&&keys(c,'expiresAtMs,issuedAtMs,issuer,packetSignature,runId,signature')&&validMeta(c,now)&&
    c.issuer===config.host&&typeof c.packetSignature==='string'&&hex64.test(c.packetSignature)&&typeof c.signature==='string'&&hex64.test(c.signature)&&
    safeEqual(c.signature,hmac(config.key,'consume',[...meta(c),c.packetSignature]));
}
export function makeTransportReceipt(config,p){
  return {ok:true,synthetic:true,externalLogin:false,vmStarted:false,receipt:hmac(config.key,'receipt',[...meta(p),p.signature])};
}
export function validTransportReceipt(config,p,r){
  return !!config&&keys(r,'externalLogin,ok,receipt,synthetic,vmStarted')&&r.ok===true&&r.synthetic===true&&r.externalLogin===false&&r.vmStarted===false&&
    typeof r.receipt==='string'&&hex64.test(r.receipt)&&safeEqual(r.receipt,hmac(config.key,'receipt',[...meta(p),p.signature]));
}
