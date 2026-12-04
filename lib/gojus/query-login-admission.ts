import 'server-only';
import {createHash,createPrivateKey,createPublicKey,randomBytes} from 'node:crypto';
import {createQueryWorkerChallenge,verifyQueryWorkerRegistration,verifyQueryConsume,signQueryConsumedReceipt} from '@/workers/browser/query-worker-identity.mjs';
import {currentVaultKey,openCredential} from '@/lib/universal-connectors/vault';
import {GOJUS_LOGIN_URL,queryVaultBinding} from './personal-account-rules';
import {validatedLogin} from './login-rules';
import {sealQueryEnvelope,queryEnvelopeBinding} from '@/workers/browser/query-login-envelope.mjs';
import {Prisma,type PrismaClient} from '@prisma/client';
import {prisma} from '@/lib/prisma';
import {personalProductionConfig} from './personal-account-rules';

export type QueryScope={operation:'ai_query_login';runId:string;tenantId:string;actorId:string;credentialId:string;credentialVersion:string;issuedAtMs:number;expiresAtMs:number};
export type QueryBinding={scope:QueryScope;recipientFingerprint:string;packetFingerprint:string};
export type QueryOperatorProof={sessionVersion:number;mfaVerifiedAt:number};
type Env=Readonly<Record<string,string|undefined>>;
type Db=Pick<PrismaClient,'$transaction'>;
type Tx=Prisma.TransactionClient;
const ttl=20_000,armMs=900_000,mfaAge=300;
export const QUERY_PILOT_COOLDOWN_MS=120_000,QUERY_PILOT_DAILY_LIMIT=5;
const dayMs=86_400_000;
const hex32=/^[a-f0-9]{32}$/,hex64=/^[a-f0-9]{64}$/,id=/^[A-Za-z0-9_-]{1,128}$/;
const hash=(parts:unknown[])=>createHash('sha256').update(JSON.stringify(['gojus-query-admission:v1',...parts])).digest('hex');
const deny=()=>new Error('Query admission unavailable');
const keys=(v:unknown,expected:string)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===expected;
const opts={isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,maxWait:2000,timeout:5000} as const;

// Dedicated namespace, independent of pilot and transport fixture. No implicit arming.
export const queryAdmissionGateKey=(tenantId:string)=>hash(['gate',tenantId]);
export const queryPilotBudgetKeys=(tenantId:string)=>({cooldown:hash(['pilot-cooldown',tenantId]),quota:hash(['pilot-quota',tenantId])});
export const queryPreparationBudgetKeys=(tenantId:string)=>({cooldown:hash(['prepare-cooldown',tenantId]),quota:hash(['prepare-quota',tenantId])});
export function queryPreparationKey(s:QueryScope,p:QueryOperatorProof,epoch:string,issuerSignature:string){return hash(['prepared',s.tenantId,s.runId,s.actorId,s.credentialId,s.credentialVersion,s.issuedAtMs,s.expiresAtMs,p.sessionVersion,p.mfaVerifiedAt,epoch,issuerSignature]);}
export const queryAdmissionRunKey=(scope:QueryScope)=>hash(['run',scope.tenantId,scope.runId]);
export function queryCredentialVersion(row:{keyId:string;ciphertext:string}){
  return hash(['credential-version',row.keyId,row.ciphertext]);
}
export function queryAdmissionBindingKey(b:QueryBinding,p:QueryOperatorProof,epoch:string){
  const s=b.scope;
  return hash(['binding',s.operation,s.runId,s.tenantId,s.actorId,s.credentialId,s.credentialVersion,s.issuedAtMs,s.expiresAtMs,b.recipientFingerprint,b.packetFingerprint,p.sessionVersion,p.mfaVerifiedAt,epoch]);
}
export function queryReleaseGrantReason(env:Env):string|null{
  try{
    const issuer=env.VERCEL_URL||'',worker=env.GOJUS_QUERY_WORKER_HOST||'';
    const suffix='-agenciarhodes-2076s-projects.vercel.app';
    const exact=(h:string,p:string)=>h.endsWith(suffix)&&new RegExp('^'+p+'-[a-z0-9]+$').test(h.slice(0,-suffix.length))&&!h.slice(0,-suffix.length).endsWith('-staging');
    if(env.GOJUS_QUERY_RELEASE_KEYS_VERIFIED!=='1'||!exact(issuer,'flipform')||!exact(worker,'flip-browser'))return null;
    const raw=env.GOJUS_QUERY_ISSUER_SIGNING_KEY||'',pub=env.GOJUS_QUERY_WORKER_PUBLIC_KEY||'';
    if(!/^[A-Za-z0-9_-]{64}$/.test(raw)||!/^[A-Za-z0-9_-]{59}$/.test(pub))return null;
    const der=Buffer.from(raw,'base64url'),workerDer=Buffer.from(pub,'base64url');
    try{
      if(der.length!==48||der.toString('base64url')!==raw||workerDer.length!==44||workerDer.toString('base64url')!==pub)return null;
      const signer=createPrivateKey({key:der,format:'der',type:'pkcs8'});
      const workerKey=createPublicKey({key:workerDer,format:'der',type:'spki'});
      if(signer.asymmetricKeyType!=='ed25519'||workerKey.asymmetricKeyType!=='ed25519')return null;
      const issuerPub=createPublicKey(signer).export({format:'der',type:'spki'}).toString('base64url');
      if(issuerPub===pub||workerKey.export({format:'der',type:'spki'}).toString('base64url')!==pub)return null;
      return 'gojus-query-release:v1:'+hash(['release',issuer,worker,issuerPub,pub]);
    }finally{der.fill(0);}
  }catch{return null;}
}
async function lockQueryRelease(tx:Tx,tenantId:string,env:Env,now:Date,expiry:Date){
  if(env.GOJUS_QUERY_EXTERNAL_LOGIN_ENABLED!=='1')return; // existing offline suites only; HTTP runtime requires 1
  const reason=queryReleaseGrantReason(env);
  if(!reason)throw deny();
  const rows=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenant_entitlement_grants
    WHERE tenant_id=${tenantId} AND feature='gojus_robot' AND reason=${reason}
      AND enabled=true AND revoked_at IS NULL AND starts_at<=${now} AND expires_at>=${expiry}
      AND length(trim(approved_by))>0 FOR SHARE`;
  if(rows.length!==1)throw deny();
}
function allowedConfig(env:Env,s:QueryScope){
  return env.GOJUS_QUERY_LOGIN_ADMISSION_ENABLED==='1'&&env.GOJUS_TRANSPORT_FIXTURE_ENABLED==='0'&&personalProductionConfig(env,s.tenantId);
}
function validScope(s:QueryScope,p:QueryOperatorProof,now:number){
  return keys(s,'actorId,credentialId,credentialVersion,expiresAtMs,issuedAtMs,operation,runId,tenantId')&&
    keys(p,'mfaVerifiedAt,sessionVersion')&&s.operation==='ai_query_login'&&
    [s.tenantId,s.actorId,s.credentialId].every(v=>typeof v==='string'&&id.test(v))&&typeof s.runId==='string'&&hex32.test(s.runId)&&
    typeof s.credentialVersion==='string'&&hex64.test(s.credentialVersion)&&
    Number.isSafeInteger(s.issuedAtMs)&&Number.isSafeInteger(s.expiresAtMs)&&s.issuedAtMs>0&&s.issuedAtMs<=now&&s.expiresAtMs>now&&s.expiresAtMs-s.issuedAtMs===ttl&&
    Number.isSafeInteger(p.sessionVersion)&&p.sessionVersion>=0&&Number.isSafeInteger(p.mfaVerifiedAt)&&p.mfaVerifiedAt>0&&p.mfaVerifiedAt<=Math.floor(now/1000)&&Math.floor(now/1000)-p.mfaVerifiedAt<mfaAge;
}
function valid(b:QueryBinding,p:QueryOperatorProof,now:number){
  return keys(b,'packetFingerprint,recipientFingerprint,scope')&&
    [b.recipientFingerprint,b.packetFingerprint].every(v=>typeof v==='string'&&hex64.test(v))&&validScope(b.scope,p,now);
}
async function dbNow(tx:Tx){
  const rows=await tx.$queryRaw<Array<{now:Date}>>`SELECT clock_timestamp() AS now`;
  if(!rows[0]?.now)throw deny();
  return rows[0].now;
}
async function lockOperator(tx:Tx,tenantId:string,actorId:string,p:QueryOperatorProof){
  // An explicit, current developer grant, active allowlist and membership, MFA, session version.
  const operators=await tx.$queryRaw<Array<{id:string}>>`
    SELECT u.id FROM users u JOIN tenant_users m ON m.user_id=u.id AND m.tenant_id=${tenantId}
    JOIN developer_tenant_grants d ON d.user_id=u.id AND d.tenant_id=m.tenant_id
    JOIN allowed_users a ON a.email=u.email AND a.tenant_id=m.tenant_id
    WHERE u.id=${actorId} AND u.session_version=${p.sessionVersion} AND u.mfa_enabled_at IS NOT NULL
      AND m.status='active' AND d.revoked_at IS NULL AND a.active=true AND a.status='active'
    FOR SHARE OF u,m,d,a`;
  if(operators.length!==1)throw deny();
}
function freshProof(p:QueryOperatorProof,now:number){
  return keys(p,'mfaVerifiedAt,sessionVersion')&&Number.isSafeInteger(p.sessionVersion)&&p.sessionVersion>=0&&Number.isSafeInteger(p.mfaVerifiedAt)&&p.mfaVerifiedAt>0&&p.mfaVerifiedAt<=Math.floor(now/1000)&&Math.floor(now/1000)-p.mfaVerifiedAt<mfaAge;
}
// Locks the tenant (also used by vault mutations) and current authorization rows.
// Callers must supply trusted, server-derived bindings only, never data directly from a browser/AI.
async function authorize(tx:Tx,s:QueryScope,p:QueryOperatorProof,env:Env){
  if(!validScope(s,p,(await dbNow(tx)).getTime())||!allowedConfig(env,s))throw deny();
  const tenants=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenants WHERE id=${s.tenantId} AND status='active' FOR UPDATE`;
  if(tenants.length!==1)throw deny();
  const gates=await tx.$queryRaw<Array<{count:number;reset_at:Date;updated_at:Date}>>`
    SELECT count,reset_at,updated_at FROM rate_limit_buckets WHERE key_hash=${queryAdmissionGateKey(s.tenantId)} FOR UPDATE`;
  const gate=gates[0];
  const now=await dbNow(tx);
  if(gate?.count!==1||gate.reset_at.getTime()<=now.getTime()||gate.reset_at.getTime()-now.getTime()>armMs||gate.reset_at.getTime()<s.expiresAtMs||gate.updated_at.getTime()>s.issuedAtMs)throw deny();
  await lockOperator(tx,s.tenantId,s.actorId,p);
  const subscription=await tx.subscription.findFirst({where:{tenantId:s.tenantId},orderBy:[{createdAt:'desc'},{id:'desc'}],select:{status:true}});
  if(subscription&&!['active','courtesy','trialing'].includes(subscription.status))throw deny();
  const grants=await tx.$queryRaw<Array<{feature:string}>>`
    SELECT feature FROM tenant_entitlement_grants WHERE tenant_id=${s.tenantId}
      AND feature IN ('gojus_robot','gojus_personal_accounts') AND enabled=true AND revoked_at IS NULL
      AND reason NOT LIKE 'gojus-query-release:v1:%' AND reason<>'gojus-oidc-probe-v1'
      AND starts_at<=${now} AND expires_at>=${new Date(s.expiresAtMs)}
      AND length(trim(approved_by))>0 AND length(trim(reason))>0 FOR SHARE`;
  if(!['gojus_robot','gojus_personal_accounts'].every(f=>grants.some(g=>g.feature===f)))throw deny();
  await lockQueryRelease(tx,s.tenantId,env,now,new Date(s.expiresAtMs));
  const slots=await tx.$queryRaw<Array<{id:string}>>`
    SELECT id FROM universal_connections WHERE tenant_id=${s.tenantId} AND provider_id='gojus_browser'
      AND auth_method='browser_login:ai_query:v1' AND enabled=false AND revoked_at IS NULL FOR SHARE`;
  if(slots.length!==1||slots[0]?.id!==s.credentialId)throw deny();
  const credentials=await tx.$queryRaw<Array<{key_id:string;ciphertext:string}>>`
    SELECT key_id,ciphertext FROM universal_connection_credentials WHERE tenant_id=${s.tenantId} AND connection_id=${s.credentialId} FOR SHARE`;
  if(credentials.length!==1||queryCredentialVersion({keyId:credentials[0]!.key_id,ciphertext:credentials[0]!.ciphertext})!==s.credentialVersion)throw deny();
  const final=await dbNow(tx);
  if(!validScope(s,p,final.getTime())||gate.reset_at.getTime()<=final.getTime())throw deny();
  return {now:final,epoch:hash(['epoch',gate.updated_at.toISOString(),gate.reset_at.toISOString()]),credential:{keyId:credentials[0]!.key_id,ciphertext:credentials[0]!.ciphertext}};
}

async function reserveAuthorized(tx:Tx,b:QueryBinding,p:QueryOperatorProof,now:Date,epoch:string){
  const expiry=new Date(b.scope.expiresAtMs);
  const result=await tx.$queryRaw<Array<{key_hash:string}>>`
    INSERT INTO rate_limit_buckets(key_hash,count,reset_at,updated_at)
    VALUES(${queryAdmissionRunKey(b.scope)},0,${expiry},${now}),
      (${queryAdmissionBindingKey(b,p,epoch)},0,${expiry},${now})
    ON CONFLICT(key_hash) DO NOTHING RETURNING key_hash`;
  if(result.length!==2)throw deny();
  await tx.universalConnectionAudit.create({data:{tenantId:b.scope.tenantId,connectionId:b.scope.credentialId,actorUserId:b.scope.actorId,action:'gojus.query_admission.reserved'}});
  if(!valid(b,p,(await dbNow(tx)).getTime()))throw deny();
}
// Offline integration component: there is no API, worker transport or arming function.
// The caller must have independently authenticated the worker/issuer before invoking either method.
export async function reserveQueryAdmission(b:QueryBinding,p:QueryOperatorProof,db:Db=prisma,env:Env=process.env):Promise<boolean>{
  try{
    await db.$transaction(async tx=>{
      if(!valid(b,p,(await dbNow(tx)).getTime()))throw deny();
      const {now,epoch}=await authorize(tx,b.scope,p,env);
      await reserveAuthorized(tx,b,p,now,epoch);
    },opts);
    return true;
  }catch{return false;}
}
export async function consumeQueryAdmission(b:QueryBinding,p:QueryOperatorProof,db:Db=prisma,env:Env=process.env):Promise<boolean>{
  try{
    await db.$transaction(async tx=>{
      if(!valid(b,p,(await dbNow(tx)).getTime()))throw deny();
      const {epoch}=await authorize(tx,b.scope,p,env);
      const run=queryAdmissionRunKey(b.scope),binding=queryAdmissionBindingKey(b,p,epoch);
      const result=await tx.$queryRaw<Array<{key_hash:string}>>`
        UPDATE rate_limit_buckets SET count=1,updated_at=clock_timestamp()
        WHERE key_hash IN (${run},${binding}) AND count=0 AND reset_at=${new Date(b.scope.expiresAtMs)} AND reset_at>clock_timestamp()
        RETURNING key_hash`;
      if(result.length!==2)throw deny();
      await tx.universalConnectionAudit.create({data:{tenantId:b.scope.tenantId,connectionId:b.scope.credentialId,actorUserId:b.scope.actorId,action:'gojus.query_admission.consumed'}});
      if(!valid(b,p,(await dbNow(tx)).getTime()))throw deny();
    },opts);
    return true;
  }catch{return false;}
}


// Charge successful envelope reservations only. No memory fallback, no refund after commit.
// Future orchestrator must also cap VM creation BEFORE provisioning the runtime.
async function chargeQueryPilot(tx:Tx,tenantId:string,now:Date,preparation=false){
  const k=preparation?queryPreparationBudgetKeys(tenantId):queryPilotBudgetKeys(tenantId);
  for(const [key,limit,window] of [[k.cooldown,1,QUERY_PILOT_COOLDOWN_MS],[k.quota,QUERY_PILOT_DAILY_LIMIT,dayMs]] as const){
    const result=await tx.$queryRaw<Array<{count:number}>>`
      INSERT INTO rate_limit_buckets(key_hash,count,reset_at,updated_at)
      VALUES(${key},1,${new Date(now.getTime()+window)},${now})
      ON CONFLICT(key_hash) DO UPDATE SET
        count=CASE WHEN rate_limit_buckets.reset_at<=${now} THEN 1 ELSE rate_limit_buckets.count+1 END,
        reset_at=CASE WHEN rate_limit_buckets.reset_at<=${now} THEN EXCLUDED.reset_at ELSE rate_limit_buckets.reset_at END,
        updated_at=${now}
      WHERE rate_limit_buckets.reset_at<=${now} OR rate_limit_buckets.count<${limit}
      RETURNING count`;
    if(result.length!==1)throw deny();
  }
}

// Internal issuer only. The future orchestrator must enforce network identity and challenge provenance,
// establish scope/proof from the verified server session, and enforce billing and cost policy.
// No public route, worker network call, or automatic credential retrieval is introduced here.
export async function issueReservedQueryEnvelope(scope:QueryScope,proof:QueryOperatorProof,registration:unknown,db:Db=prisma,env:Env=process.env){
  try{
    if(env.GOJUS_QUERY_VAULT_TRANSPORT_ENABLED!=='1'||!allowedConfig(env,scope))return null;
    // Snapshot primitive-only trusted inputs before the asynchronous transaction.
    const s={...scope},p={...proof};
    if(!validScope(s,p,Date.now())||env.GOJUS_QUERY_WORKER_IDENTITY_ENABLED!=='1')return null;
    const raw=env.GOJUS_QUERY_ISSUER_SIGNING_KEY||'';
    if(!/^[A-Za-z0-9_-]{64}$/.test(raw))return null;
    const der=Buffer.from(raw,'base64url');
    try{
      if(der.length!==48||der.toString('base64url')!==raw)return null;
      const signer=createPrivateKey({key:der,format:'der',type:'pkcs8'});
      if(signer.asymmetricKeyType!=='ed25519')return null;
      const r=structuredClone(registration);
      const recipientPublicKey=verifyQueryWorkerRegistration({registration:r,scope:s,issuerHost:env.VERCEL_URL,workerHost:env.GOJUS_QUERY_WORKER_HOST,issuerKey:createPublicKey(signer),workerPublicKey:env.GOJUS_QUERY_WORKER_PUBLIC_KEY});
      if(!recipientPublicKey)return null;
      return await db.$transaction(async tx=>{
        const {now,epoch,credential}=await authorize(tx,s,p,env);
        const signature=(r as {issuerSignature:string}).issuerSignature;
        const prepared=await tx.$queryRaw<Array<{count:number}>>`UPDATE rate_limit_buckets SET count=1,updated_at=clock_timestamp()
          WHERE key_hash=${queryPreparationKey(s,p,epoch,signature)} AND count=0 AND reset_at=${new Date(s.expiresAtMs)}
          AND reset_at>clock_timestamp() RETURNING count`;
        if(prepared.length!==1)throw deny();
        await chargeQueryPilot(tx,s.tenantId,now);
        // Authorize and lock the exact query slot before decrypting. No per-member slot fallback.
        const vaultKey=currentVaultKey({UNIVERSAL_CONNECT_VAULT_KEY:env.GOJUS_PRODUCTION_VAULT_KEY,UNIVERSAL_CONNECT_VAULT_KEY_ID:env.GOJUS_PRODUCTION_VAULT_KEY_ID});
        try{
          const value:unknown=JSON.parse(openCredential(credential,queryVaultBinding(s.tenantId,s.credentialId),vaultKey));
          if(!keys(value,'email,password,url'))throw deny();
          const login=validatedLogin(value,GOJUS_LOGIN_URL);
          if(!login)throw deny();
          const packet=sealQueryEnvelope({scope:s,recipientPublicKey,signingKey:signer,login:{email:login.email,password:login.password},now:now.getTime()});
          const binding=queryEnvelopeBinding(packet,now.getTime()) as QueryBinding;
          await reserveAuthorized(tx,binding,p,now,epoch);
          return packet;
        }finally{vaultKey.bytes.fill(0);}
      },opts);
    }finally{der.fill(0);}
  }catch{return null;}
}


// Server-internal adapter. Only trusted server-side orchestration may supply scope/proof.
// Network OIDC admission and verified session provenance remain mandatory before exposing a route.
export async function consumeRegisteredQueryEnvelope(scope:QueryScope,proof:QueryOperatorProof,registration:unknown,claim:unknown,db:Db=prisma,env:Env=process.env){
  try{
    const s={...scope},p={...proof};
    if(env.GOJUS_QUERY_VAULT_TRANSPORT_ENABLED!=='1'||env.GOJUS_QUERY_WORKER_IDENTITY_ENABLED!=='1'||
       !allowedConfig(env,s)||!validScope(s,p,Date.now()))return null;
    const raw=env.GOJUS_QUERY_ISSUER_SIGNING_KEY||'';
    if(!/^[A-Za-z0-9_-]{64}$/.test(raw))return null;
    const der=Buffer.from(raw,'base64url');
    try{
      if(der.length!==48||der.toString('base64url')!==raw)return null;
      const signer=createPrivateKey({key:der,format:'der',type:'pkcs8'});
      if(signer.asymmetricKeyType!=='ed25519')return null;
      // Clone JSON-like inputs so later caller mutation cannot change the signed binding.
      const r=structuredClone(registration),c=structuredClone(claim);
      if(!verifyQueryConsume({registration:r,claim:c,scope:s,issuerHost:env.VERCEL_URL,workerHost:env.GOJUS_QUERY_WORKER_HOST,issuerKey:createPublicKey(signer),workerPublicKey:env.GOJUS_QUERY_WORKER_PUBLIC_KEY}))return null;
      const verified=c as {binding:QueryBinding;workerSignature:string};
      if(!await consumeQueryAdmission(verified.binding,p,db,env))return null;
      // Fail closed if the ticket expires after the database commit. It stays consumed.
      return signQueryConsumedReceipt({registration:r,claim:verified,signingKey:signer});
    }finally{der.fill(0);}
  }catch{return null;}
}


// Internal gate management. This is NOT a public endpoint or a VM stop.
// Caller must derive the actor and MFA proof from the verified server session, and obtain
// explicit operator approval. Stop is available even when execution flags are disabled.
type GateActor={tenantId:string;actorId:string};
function gatePerimeter(env:Env,actor:GateActor){
  return typeof actor.tenantId==='string'&&id.test(actor.tenantId)&&typeof actor.actorId==='string'&&id.test(actor.actorId)&&
    env.VERCEL==='1'&&env.VERCEL_ENV==='production'&&/^flipform-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(env.VERCEL_URL||'')&&
    env.GOJUS_PERSONAL_ACCOUNTS_PRODUCTION_TENANT_ID===actor.tenantId;
}
export async function changeQueryPilotGate(actor:GateActor,proof:QueryOperatorProof,action:'arm'|'stop',db:Db=prisma,env:Env=process.env):Promise<boolean>{
  try{
    if(!gatePerimeter(env,actor)||!freshProof(proof,Date.now())||!['arm','stop'].includes(action))return false;
    const a={...actor},p={...proof};
    if(action==='arm'&&(!personalProductionConfig(env,a.tenantId)||env.GOJUS_QUERY_LOGIN_ADMISSION_ENABLED!=='1'||
      env.GOJUS_TRANSPORT_FIXTURE_ENABLED!=='0'||env.GOJUS_QUERY_VAULT_TRANSPORT_ENABLED!=='1'||env.GOJUS_QUERY_WORKER_IDENTITY_ENABLED!=='1'))return false;
    await db.$transaction(async tx=>{
      const tenant=await tx.$queryRaw<Array<{status:string}>>`SELECT status::text AS status FROM tenants WHERE id=${a.tenantId} FOR UPDATE`;
      if(tenant.length!==1||(action==='arm'&&tenant[0]?.status!=='active'))throw deny();
      // Match admission lock ordering: tenant, gate, operator, then entitlement.
      const gates=await tx.$queryRaw<Array<{count:number;reset_at:Date;updated_at:Date}>>`SELECT count,reset_at,updated_at FROM rate_limit_buckets WHERE key_hash=${queryAdmissionGateKey(a.tenantId)} FOR UPDATE`;
      await lockOperator(tx,a.tenantId,a.actorId,p);
      const now=await dbNow(tx);
      if(!freshProof(p,now.getTime()))throw deny();
      if(action==='arm'){
        // Do not extend an existing open window or overwrite an active authorization.
        if(gates[0]?.count===1&&gates[0].reset_at.getTime()>now.getTime())throw deny();
        const expiry=new Date(now.getTime()+armMs);
        const grants=await tx.$queryRaw<Array<{feature:string}>>`SELECT feature FROM tenant_entitlement_grants
          WHERE tenant_id=${a.tenantId} AND feature IN ('gojus_robot','gojus_personal_accounts') AND enabled=true AND revoked_at IS NULL
      AND reason NOT LIKE 'gojus-query-release:v1:%' AND reason<>'gojus-oidc-probe-v1'
          AND starts_at<=${now} AND expires_at>=${expiry} AND length(trim(approved_by))>0 AND length(trim(reason))>0 FOR SHARE`;
        if(!['gojus_robot','gojus_personal_accounts'].every(f=>grants.some(g=>g.feature===f)))throw deny();
        await lockQueryRelease(tx,a.tenantId,env,now,expiry);
        const subscription=await tx.subscription.findFirst({where:{tenantId:a.tenantId},orderBy:[{createdAt:'desc'},{id:'desc'}],select:{status:true}});
        // Pilot is intentionally stricter than the normal application grace-period policy.
        if(subscription&&!['active','courtesy','trialing'].includes(subscription.status))throw deny();
      }
      // Epoch must strictly advance even when stop and arm are called within a millisecond.
      const epoch=new Date(Math.max(now.getTime(),(gates[0]?.updated_at.getTime()??0)+1));
      const expiry=action==='arm'?new Date(now.getTime()+armMs):now;
      const count=action==='arm'?1:0;
      await tx.rateLimitBucket.upsert({where:{keyHash:queryAdmissionGateKey(a.tenantId)},create:{keyHash:queryAdmissionGateKey(a.tenantId),count,resetAt:expiry,updatedAt:epoch},update:{count,resetAt:expiry,updatedAt:epoch}});
      await tx.auditLog.create({data:{tenantId:a.tenantId,userId:a.actorId,entityType:'gojus_query_gate',entityId:a.tenantId,action:action==='arm'?'gojus.query_gate.armed':'gojus.query_gate.stopped'}});
    },opts);
    return true;
  }catch{return false;}
}


// Server-internal preflight. The caller must supply a verified session, never request body identity.
// The preparation budget is charged before any worker contact, including failed later attempts.
export async function prepareQueryPilotRun(actor:GateActor,proof:QueryOperatorProof,db:Db=prisma,env:Env=process.env){
  try{
    const a={...actor},p={...proof};
    if(!gatePerimeter(env,a)||!freshProof(p,Date.now())||!personalProductionConfig(env,a.tenantId)||
      env.GOJUS_QUERY_LOGIN_ADMISSION_ENABLED!=='1'||env.GOJUS_TRANSPORT_FIXTURE_ENABLED!=='0'||
      env.GOJUS_QUERY_VAULT_TRANSPORT_ENABLED!=='1'||env.GOJUS_QUERY_WORKER_IDENTITY_ENABLED!=='1')return null;
    const raw=env.GOJUS_QUERY_ISSUER_SIGNING_KEY||'';
    const workerHost=env.GOJUS_QUERY_WORKER_HOST||'',issuerHost=env.VERCEL_URL||'';
    if(!/^[A-Za-z0-9_-]{64}$/.test(raw)||!env.GOJUS_QUERY_WORKER_PUBLIC_KEY)return null;
    const der=Buffer.from(raw,'base64url');
    try{
      if(der.length!==48||der.toString('base64url')!==raw)return null;
      const signer=createPrivateKey({key:der,format:'der',type:'pkcs8'});
      if(signer.asymmetricKeyType!=='ed25519')return null;
      return await db.$transaction(async tx=>{
        const tenant=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenants WHERE id=${a.tenantId} AND status='active' FOR UPDATE`;
        if(tenant.length!==1)throw deny();
        const slots=await tx.universalConnection.findMany({where:{tenantId:a.tenantId,providerId:'gojus_browser',authMethod:'browser_login:ai_query:v1',enabled:false,revokedAt:null},select:{id:true,credential:{select:{keyId:true,ciphertext:true}}},take:2});
        if(slots.length!==1||!slots[0]?.credential)throw deny();
        const start=await dbNow(tx);
        const scope:QueryScope={operation:'ai_query_login',runId:randomBytes(16).toString('hex'),tenantId:a.tenantId,actorId:a.actorId,credentialId:slots[0].id,credentialVersion:queryCredentialVersion(slots[0].credential),issuedAtMs:start.getTime(),expiresAtMs:start.getTime()+ttl};
        const {now,epoch}=await authorize(tx,scope,p,env);
        const subscription=await tx.subscription.findFirst({where:{tenantId:a.tenantId},orderBy:[{createdAt:'desc'},{id:'desc'}],select:{status:true}});
        if(subscription&&!['active','courtesy','trialing'].includes(subscription.status))throw deny();
        await chargeQueryPilot(tx,a.tenantId,now,true);
        const request=createQueryWorkerChallenge({scope,issuerHost,workerHost,signingKey:signer,now:now.getTime()});
        const key=queryPreparationKey(scope,p,epoch,request.issuerSignature);
        await tx.rateLimitBucket.create({data:{keyHash:key,count:0,resetAt:new Date(scope.expiresAtMs),updatedAt:now}});
        await tx.auditLog.create({data:{tenantId:a.tenantId,userId:a.actorId,entityType:'gojus_query_run',entityId:scope.runId,action:'gojus.query_run.prepared'}});
        if(!validScope(scope,p,(await dbNow(tx)).getTime()))throw deny();
        return {scope,proof:p,request};
      },opts);
    }finally{der.fill(0);}
  }catch{return null;}
}
