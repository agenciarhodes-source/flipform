import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { withPermission } from '@/lib/rbac-server';
import { tenantHasMessagingPlan, messagingPlanRequired } from '@/lib/billing/plan-access';
import { parseOperationReadQuery } from '@/lib/operation-access/qa-read-policy';
import { stagingOperationReadAllowed } from '@/lib/operation-access/staging-perimeter';
import { readOperationResource } from '@/lib/operation-access/qa-read';

export const GET=withPermission('LEADS_VIEW',async(req,session)=>{
  const headers={'Cache-Control':'no-store'};
  const missing=()=>NextResponse.json({error:'Não encontrado.'},{status:404,headers});
  if(!stagingOperationReadAllowed(process.env,session.tenantId))return missing();
  const query=parseOperationReadQuery(req.nextUrl.searchParams);
  if(!query)return NextResponse.json({error:'Filtro inválido.'},{status:400,headers});
  try{
    if(query.resource==='conversations'&&!(await tenantHasMessagingPlan(session.tenantId)))return messagingPlanRequired();
    const rows=await prisma.$transaction(tx=>readOperationResource(tx,session,query,'staging'),
      {isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
    if(!rows||(query.id&&rows.length===0))return missing();
    return NextResponse.json({items:rows.slice(0,100),truncated:rows.length>100,stagingProjection:true},{headers});
  }catch{return NextResponse.json({error:'Consulta de homologação indisponível.'},{status:503,headers});}
});
