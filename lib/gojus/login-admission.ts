import {createHash} from 'node:crypto';
import {Prisma,type PrismaClient} from '@prisma/client';
import {prisma} from '@/lib/prisma';

// Dedicated namespace; the generic rate limiter's in-memory fallback is never used.
// Pilot limits: one admission globally per 120s, at most 20 globally and 5 per tenant per 24h.
export const GOJUS_ADMISSION_COOLDOWN_MS=120_000;
export const GOJUS_ADMISSION_ARM_MS=900_000;
const DAY_MS=86_400_000;
const hash=(key:string)=>createHash('sha256').update('gojus-login-admission:v1:'+key).digest('hex');
export const GOJUS_ADMISSION_GATE=hash('gate');
export function gojusAdmissionKeys(tenantId:string){
  return {globalCooldown:hash('global:cooldown'),tenantCooldown:hash('tenant:'+tenantId+':cooldown'),globalQuota:hash('global:quota'),tenantQuota:hash('tenant:'+tenantId+':quota')};
}
type Db=Pick<PrismaClient,'$transaction'|'$queryRaw'>;
type Gate={count:number;reset_at:Date};
type Tx=Prisma.TransactionClient;
function armed(gate:Gate|undefined,now:Date){
  const delta=gate?new Date(gate.reset_at).getTime()-now.getTime():0;
  return gate?.count===1&&delta>0&&delta<=GOJUS_ADMISSION_ARM_MS;
}
export async function gojusAdmissionOpen(db:Db=prisma):Promise<boolean>{
  try{
    const rows=await db.$queryRaw<Array<Gate&{db_now:Date}>>(Prisma.sql`
      SELECT count, reset_at, clock_timestamp() AS db_now FROM rate_limit_buckets
      WHERE key_hash=${GOJUS_ADMISSION_GATE}
    `);
    return !!rows[0]&&armed(rows[0],rows[0].db_now);
  }catch{return false;}
}
async function consume(tx:Tx,key:string,limit:number,windowMs:number,now:Date){
  const resetAt=new Date(now.getTime()+windowMs);
  const rows=await tx.$queryRaw<Array<{count:number}>>(Prisma.sql`
    INSERT INTO rate_limit_buckets (key_hash,count,reset_at,updated_at)
    VALUES (${key},1,${resetAt},${now})
    ON CONFLICT (key_hash) DO UPDATE SET
      count=CASE WHEN rate_limit_buckets.reset_at<=${now} THEN 1 ELSE rate_limit_buckets.count+1 END,
      reset_at=CASE WHEN rate_limit_buckets.reset_at<=${now} THEN ${resetAt} ELSE rate_limit_buckets.reset_at END,
      updated_at=${now}
    WHERE rate_limit_buckets.reset_at<=${now} OR rate_limit_buckets.count<${limit}
    RETURNING count
  `);
  if(rows.length!==1)throw new Error('Admission denied');
}
export async function admitGoJusLogin(tenantId:string,db:Db=prisma):Promise<boolean>{
  if(!tenantId||tenantId.length>128)return false;
  const k=gojusAdmissionKeys(tenantId);
  try{
    await db.$transaction(async tx=>{
      // A single shared row serializes all admissions and operational revocation.
      // A missing/disabled/expired row never implicitly enables the gate.
      const gates=await tx.$queryRaw<Gate[]>(Prisma.sql`
        SELECT count,reset_at FROM rate_limit_buckets WHERE key_hash=${GOJUS_ADMISSION_GATE} FOR UPDATE
      `);
      const times=await tx.$queryRaw<Array<{now:Date}>>(Prisma.sql`SELECT clock_timestamp() AS now`);
      const now=times[0]?.now;
      if(!now||!armed(gates[0],now))throw new Error('Admission denied');
      await consume(tx,k.globalCooldown,1,GOJUS_ADMISSION_COOLDOWN_MS,now);
      await consume(tx,k.tenantCooldown,1,GOJUS_ADMISSION_COOLDOWN_MS,now);
      await consume(tx,k.globalQuota,20,DAY_MS,now);
      await consume(tx,k.tenantQuota,5,DAY_MS,now);
    },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,maxWait:2000,timeout:5000});
    return true;
  }catch{return false;}
}


/** Global pilot emergency stop; caller must verify platform operator authorization. */
export async function closeGoJusAdmission(actor:{tenantId:string;userId:string},db:Db=prisma):Promise<boolean>{
  if(!actor.tenantId||!actor.userId)return false;
  try{
    await db.$transaction(async tx=>{
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO rate_limit_buckets (key_hash,count,reset_at,updated_at)
        VALUES (${GOJUS_ADMISSION_GATE},0,clock_timestamp(),clock_timestamp())
        ON CONFLICT (key_hash) DO UPDATE SET count=0,reset_at=clock_timestamp(),updated_at=clock_timestamp()
      `);
      // Keep the gate closed even if a later audit write is unavailable.
    },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,maxWait:2000,timeout:5000});
    return true;
  }catch{return false;}
}
