import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { withPermission } from '@/lib/rbac-server';
import { operationQaAllowed } from '@/lib/operation-access/qa-read-policy';
import { parseNegotiationLeadId } from '@/lib/cessao-credit/negotiation-projection';
import { readNegotiationSheet } from '@/lib/cessao-credit/negotiation-read';

export const GET=withPermission('LEADS_VIEW',async(req,session)=>{
  const headers={'Cache-Control':'no-store'};
  const missing=()=>NextResponse.json({error:'Não encontrado.'},{status:404,headers});
  if(!operationQaAllowed(process.env,req.nextUrl.hostname))return missing();
  const leadId=parseNegotiationLeadId(req.nextUrl.searchParams);
  if(!leadId)return NextResponse.json({error:'Filtro inválido.'},{status:400,headers});
  try{
    const sheet=await prisma.$transaction(tx=>readNegotiationSheet(tx,session,leadId),
      {isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
    return sheet?NextResponse.json(sheet,{headers}):missing();
  }catch{return NextResponse.json({error:'Consulta de homologação indisponível.'},{status:503,headers});}
});
