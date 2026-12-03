import 'server-only';
import {NextResponse} from 'next/server';
import {Prisma} from '@prisma/client';
import {prisma} from '@/lib/prisma';
import {operationQaAllowed} from './qa-read-policy';
import {readOperationResource} from './qa-read';
import type {ScopeIdentity} from './stored-scope';

/** Existing detail endpoints use a minimal synthetic projection in local QA.
 * Never expose nested legacy history, messages, attachments or tasks in this mode. */
export async function operationQaDetail(identity:ScopeIdentity,hostname:string,resource:'pipelines'|'leads',id:string):Promise<NextResponse|null>{
  if(!operationQaAllowed(process.env,hostname))return null;
  const headers={'Cache-Control':'no-store'};
  const notFound=()=>NextResponse.json({error:'Não encontrado.'},{status:404,headers});
  if(!/^[A-Za-z0-9_-]{1,200}$/.test(id))return notFound();
  try{
    const rows=await prisma.$transaction(tx=>readOperationResource(tx,identity,{resource,id}),
      {isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
    if(!rows||rows.length!==1)return notFound();
    return NextResponse.json({[resource==='pipelines'?'pipeline':'lead']:rows[0],qaProjection:true},{headers});
  }catch{return NextResponse.json({error:'Consulta de homologação indisponível.'},{status:503,headers});}
}
