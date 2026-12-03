import 'server-only';
import {createHash} from 'node:crypto';
import {Prisma,type PrismaClient} from '@prisma/client';
import {prisma} from '@/lib/prisma';

type Ticket={issuer:string;runId:string;issuedAtMs:number;expiresAtMs:number;packetSignature:string};
type Db=Pick<PrismaClient,'$transaction'|'$queryRaw'>;
const hash=(v:string)=>createHash('sha256').update('gojus-transport-fixture:v1:'+v).digest('hex');
export const transportFixtureCooldownKey=hash('cooldown');
export function transportFixtureTicketKey(c:Ticket){return hash(JSON.stringify([c.issuer,c.runId,c.issuedAtMs,c.expiresAtMs,c.packetSignature]));}
function validTime(c:Ticket,now:Date){
  const t=now.getTime();return c.issuedAtMs<=t&&c.expiresAtMs>t&&c.expiresAtMs-c.issuedAtMs===20_000;
}
const options={isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,maxWait:2000,timeout:5000} as const;
// Persistent replay guard; never uses the in-memory rate limiter or real login gate.
export async function reserveTransportFixture(c:Ticket,db:Db=prisma):Promise<boolean>{
  try{
    await db.$transaction(async tx=>{
      const [{now}]=await tx.$queryRaw<Array<{now:Date}>>`SELECT clock_timestamp() AS now`;
      if(!now||!validTime(c,now))throw Error('Unavailable');
      const rate=await tx.$queryRaw<Array<{count:number}>>`
        INSERT INTO rate_limit_buckets(key_hash,count,reset_at,updated_at)
        VALUES(${transportFixtureCooldownKey},1,${new Date(now.getTime()+60_000)},${now})
        ON CONFLICT(key_hash) DO UPDATE SET count=1,reset_at=EXCLUDED.reset_at,updated_at=EXCLUDED.updated_at
        WHERE rate_limit_buckets.reset_at<=${now} RETURNING count`;
      if(rate.length!==1)throw Error('Unavailable');
      const rows=await tx.$queryRaw<Array<{count:number}>>`
        INSERT INTO rate_limit_buckets(key_hash,count,reset_at,updated_at)
        VALUES(${transportFixtureTicketKey(c)},0,${new Date(c.expiresAtMs)},${now})
        ON CONFLICT(key_hash) DO NOTHING RETURNING count`;
      if(rows.length!==1)throw Error('Unavailable');
    },options);
    return true;
  }catch{return false;}
}
// Exactly one concurrent consumer can transition a reserved ticket from 0 to 1.
export async function consumeTransportFixture(c:Ticket,db:Db=prisma):Promise<boolean>{
  try{
    const rows=await db.$queryRaw<Array<{count:number}>>`
      UPDATE rate_limit_buckets SET count=1,updated_at=clock_timestamp()
      WHERE key_hash=${transportFixtureTicketKey(c)} AND count=0
        AND reset_at=${new Date(c.expiresAtMs)} AND reset_at>clock_timestamp()
      RETURNING count`;
    return rows.length===1&&rows[0]?.count===1;
  }catch{return false;}
}
