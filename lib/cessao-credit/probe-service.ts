import 'server-only';
import {createHash} from 'node:crypto';
import {Prisma} from '@prisma/client';
import {prisma} from '@/lib/prisma';
import {verifiedSession,type SessionPayload} from '@/lib/auth';
import {getWorkspace360Access} from '@/lib/workspace-360/access';
import {currentVaultKey,openCredential} from '@/lib/universal-connectors/vault';
import {cessaoConfigVisible} from './config-vault';
import {CESSAO_PROVIDER,connectionWhere} from './config-policy';
import {probeAllowed,type ProbeResult} from './probe-policy';
import {probePartnerMe} from './probe-transport';

const hash=(v:string)=>createHash('sha256').update('cessao-probe:v1:'+v).digest('hex');
async function authorized(session:SessionPayload){
  const actor=await verifiedSession(session);
  return !!actor&&actor.tenantId===session.tenantId&&actor.userId===session.userId&&
    probeAllowed(process.env,actor.tenantId)&&await cessaoConfigVisible(actor)&&
    (await getWorkspace360Access(actor)).universal;
}
async function consume(tx:Prisma.TransactionClient,key:string,limit:number,ms:number,now:Date){
  const rows=await tx.$queryRaw<Array<{count:number}>>(Prisma.sql`
    INSERT INTO rate_limit_buckets (key_hash,count,reset_at,updated_at)
    VALUES (${key},1,${new Date(now.getTime()+ms)},${now})
    ON CONFLICT (key_hash) DO UPDATE SET
      count=CASE WHEN rate_limit_buckets.reset_at<=${now} THEN 1 ELSE rate_limit_buckets.count+1 END,
      reset_at=CASE WHEN rate_limit_buckets.reset_at<=${now} THEN ${new Date(now.getTime()+ms)} ELSE rate_limit_buckets.reset_at END,
      updated_at=${now}
    WHERE rate_limit_buckets.reset_at<=${now} OR rate_limit_buckets.count<${limit}
    RETURNING count
  `);
  if(rows.length!==1)throw Error('CESSAO_ADMISSION_DENIED');
}
export async function testCessaoConnection(session:SessionPayload):Promise<ProbeResult>{
  if(!await authorized(session))return 'unavailable';
  try{
    const row=await prisma.$transaction(async tx=>{
      const locked=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenants WHERE id=${session.tenantId} FOR UPDATE`;
      if(locked.length!==1)throw Error('Unavailable');
      const rows=await tx.universalConnection.findMany({where:connectionWhere(session.tenantId),
        select:{id:true,credential:{select:{keyId:true,ciphertext:true}}},take:2});
      if(rows.length!==1||!rows[0]?.credential)throw Error('Unavailable');
      const times=await tx.$queryRaw<Array<{now:Date}>>`SELECT clock_timestamp() AS now`;
      const now=times[0]?.now;if(!now)throw Error('Unavailable');
      await consume(tx,hash('global:cooldown'),1,120000,now);
      await consume(tx,hash('global:daily'),5,86400000,now);
      return {id:rows[0].id,credential:rows[0].credential};
    },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,maxWait:2000,timeout:5000});
    if(!await authorized(session))return 'unavailable';
    const sameWhere={...connectionWhere(session.tenantId),id:row.id,credential:{is:row.credential}};
    if(!await prisma.universalConnection.findFirst({where:sameWhere,select:{id:true}}))return 'unavailable';
    const key=openCredential(row.credential,{tenantId:session.tenantId,connectionId:row.id,providerId:CESSAO_PROVIDER},currentVaultKey());
    const result=await probePartnerMe(session.tenantId,key);
    if(!await authorized(session))return 'unavailable';
    await prisma.$transaction(async tx=>{
      if(!await tx.universalConnection.findFirst({where:sameWhere,select:{id:true}}))throw Error('Unavailable');
      await tx.universalConnectionAudit.create({data:{tenantId:session.tenantId,connectionId:row.id,actorUserId:session.userId,action:'cessao.probe.'+result}});
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    return result;
  }catch(e){return e instanceof Error&&e.message==='CESSAO_ADMISSION_DENIED'?'rate_limited':'unavailable';}
}
