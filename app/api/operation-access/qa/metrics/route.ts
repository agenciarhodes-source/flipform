import {NextResponse} from 'next/server';
import {Prisma} from '@prisma/client';
import {prisma} from '@/lib/prisma';
import {withPermission} from '@/lib/rbac-server';
import {operationQaAllowed} from '@/lib/operation-access/qa-read-policy';
import {readOperationMetrics} from '@/lib/operation-access/qa-metrics';

export const GET=withPermission('DASHBOARD_VIEW',async(req,session)=>{
  const headers={'Cache-Control':'no-store'};
  if(!operationQaAllowed(process.env,req.nextUrl.hostname))return NextResponse.json({error:'Não encontrado.'},{status:404,headers});
  if(req.nextUrl.searchParams.size!==0)return NextResponse.json({error:'Filtro inválido.'},{status:400,headers});
  try{
    const result=await prisma.$transaction(tx=>readOperationMetrics(tx,session),{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
    return result?NextResponse.json(result,{headers}):NextResponse.json({error:'Não encontrado.'},{status:404,headers});
  }catch{return NextResponse.json({error:'Consulta de homologação indisponível.'},{status:503,headers});}
});
