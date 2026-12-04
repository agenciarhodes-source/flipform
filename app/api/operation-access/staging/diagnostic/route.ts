import { NextRequest, NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'node:crypto';
import { PrismaClient, Prisma } from '@prisma/client';
import { CESSAO_QA_TENANT_ID } from '@/lib/cessao-credit/staging-target';
import { hostedDiagnosticAllowed } from '@/lib/cessao-credit/hosted-diagnostic-policy';
import { currentVaultKey, sealCredential, openCredential } from '@/lib/universal-connectors/vault';
import { encryptIntegrationSecret, decryptIntegrationSecret } from '@/lib/tracking/crypto';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=15;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const missing=()=>NextResponse.json({error:'Não encontrado.'},{status:404,headers});
type Result={database_ok:boolean;catalog_ok:boolean;cessao_tables_ok:boolean;tenant_ok:boolean};
export async function GET(req:NextRequest){
  if(!hostedDiagnosticAllowed(process.env)||req.nextUrl.search)return missing();
  const token=req.headers.get('x-cessao-diagnostic-token')||'';
  if(!/^[A-Za-z0-9_-]{43}$/.test(token))return missing();
  const expected=Buffer.from(process.env.CESSAO_DIAGNOSTIC_TOKEN_SHA256||'','hex');
  const actual=createHash('sha256').update(token).digest();
  if(expected.length!==actual.length||!timingSafeEqual(expected,actual))return missing();
  let db:PrismaClient|undefined;
  try{
    db=new PrismaClient({log:[]});
    const rows=await db.$transaction(async tx=>{
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return tx.$queryRaw<Result[]>`
        SELECT current_database()='flipform_staging' AS database_ok,
          (SELECT count(*)=129 FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE') AS catalog_ok,
          (SELECT count(*)=8 FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name IN ('operation_access_configs','reserved_operations','operation_member_restrictions','operation_member_grants','cessao_binding_drafts','cessao_sheet_sync','cessao_case_snapshots','cessao_case_leads')) AS cessao_tables_ok,
          (SELECT count(*)=1 AND count(*) FILTER (WHERE id=${CESSAO_QA_TENANT_ID} AND slug='cc03-qa-cessao-homologation' AND status='active')=1 FROM public.tenants) AS tenant_ok
      `;
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,maxWait:3000,timeout:5000});
    const result=rows[0];
    if(!result||!result.database_ok||!result.catalog_ok||!result.cessao_tables_ok||!result.tenant_ok)
      return NextResponse.json({code:'CESSAO_DIAGNOSTIC_TARGET_MISMATCH'},{status:503,headers});
    let vaultReady=false,mfaCryptoReady=false;
    try{
      const key=currentVaultKey();
      const binding={tenantId:CESSAO_QA_TENANT_ID,connectionId:'diagnostic-only',providerId:'cessao_credit_junqueira'};
      vaultReady=openCredential(sealCredential('synthetic-probe',binding,key),binding,key)==='synthetic-probe';
    }catch{/* Never reveal key or error. */}
    try{mfaCryptoReady=decryptIntegrationSecret(encryptIntegrationSecret('synthetic-probe'))==='synthetic-probe';}catch{/* separate key not ready */}
    return NextResponse.json({code:'CESSAO_RUNTIME_DATABASE_OK',vaultReady,mfaCryptoReady},{headers});
  }catch{return NextResponse.json({code:'CESSAO_DIAGNOSTIC_UNAVAILABLE'},{status:503,headers});}
  finally{if(db)await db.$disconnect().catch(()=>undefined);}
}
