import 'server-only';
import {createHash} from 'node:crypto';
import {Prisma,type PrismaClient} from '@prisma/client';
import {prisma} from '@/lib/prisma';
type Packet={issuer:string;worker:string;runId:string;issuedAtMs:number;expiresAtMs:number};
type Db=Pick<PrismaClient,'$transaction'|'$queryRaw'>;
const hash=(v:unknown[])=>createHash('sha256').update(JSON.stringify(['gojus-oidc-probe:v1',...v])).digest('hex');
export const probeCooldownKey=(tenantId:string)=>hash(['cooldown',tenantId]);
export const probeTicketKey=(tenantId:string,p:Packet)=>hash(['ticket',tenantId,p.issuer,p.worker,p.runId,p.issuedAtMs,p.expiresAtMs]);
const validTime=(p:Packet,t:number)=>Number.isSafeInteger(p.issuedAtMs)&&Number.isSafeInteger(p.expiresAtMs)&&p.issuedAtMs<=t&&p.expiresAtMs>t&&p.expiresAtMs-p.issuedAtMs===20_000;
const opts={isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,maxWait:2000,timeout:5000} as const;
export async function reserveQueryProbe(tenantId:string,p:Packet,db:Db=prisma){
  try{
    await db.$transaction(async tx=>{
      const [{now}]=await tx.$queryRaw<Array<{now:Date}>>`SELECT clock_timestamp() AS now`;
      if(!now||!validTime(p,now.getTime()))throw Error('Unavailable');
      const rate=await tx.$queryRaw<Array<{count:number}>>`INSERT INTO rate_limit_buckets(key_hash,count,reset_at,updated_at)
        VALUES(${probeCooldownKey(tenantId)},1,${new Date(now.getTime()+120_000)},${now})
        ON CONFLICT(key_hash) DO UPDATE SET count=1,reset_at=EXCLUDED.reset_at,updated_at=EXCLUDED.updated_at
        WHERE rate_limit_buckets.reset_at<=${now} RETURNING count`;
      if(rate.length!==1)throw Error('Unavailable');
      const ticket=await tx.$queryRaw<Array<{count:number}>>`INSERT INTO rate_limit_buckets(key_hash,count,reset_at,updated_at)
        VALUES(${probeTicketKey(tenantId,p)},0,${new Date(p.expiresAtMs)},${now}) ON CONFLICT(key_hash) DO NOTHING RETURNING count`;
      if(ticket.length!==1)throw Error('Unavailable');
    },opts);
    return true;
  }catch{return false;}
}
export async function consumeQueryProbe(tenantId:string,p:Packet,db:Db=prisma){
  try{
    const rows=await db.$queryRaw<Array<{count:number}>>`UPDATE rate_limit_buckets SET count=1,updated_at=clock_timestamp()
      WHERE key_hash=${probeTicketKey(tenantId,p)} AND count=0 AND reset_at=${new Date(p.expiresAtMs)} AND reset_at>clock_timestamp() RETURNING count`;
    return rows.length===1&&rows[0]?.count===1;
  }catch{return false;}
}
export async function queryProbeConsumed(tenantId:string,p:Packet,db:Db=prisma){
  try{
    const rows=await db.$queryRaw<Array<{count:number}>>`SELECT count FROM rate_limit_buckets WHERE key_hash=${probeTicketKey(tenantId,p)}
      AND count=1 AND reset_at=${new Date(p.expiresAtMs)} AND reset_at>clock_timestamp()`;
    return rows.length===1;
  }catch{return false;}
}
