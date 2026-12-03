import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { withPermission } from '@/lib/rbac-server';
import { tenantHasMessagingPlan, messagingPlanRequired } from '@/lib/billing/plan-access';
import { isDisposableOperationDb, operationQaAllowed, parseOperationReadQuery } from '@/lib/operation-access/qa-read-policy';
import { readOperationResource } from '@/lib/operation-access/qa-read';

const notFound = () => NextResponse.json({ error: 'Não encontrado.' }, { status: 404 });
export const GET = withPermission('LEADS_VIEW', async (req, session) => {
  if (!operationQaAllowed(process.env, req.nextUrl.hostname) || !isDisposableOperationDb(process.env.DATABASE_URL)) return notFound();
  const query = parseOperationReadQuery(req.nextUrl.searchParams);
  if (!query) return NextResponse.json({ error: 'Filtro inválido.' }, { status: 400 });
  if (query.resource === 'conversations' && !(await tenantHasMessagingPlan(session.tenantId))) return messagingPlanRequired();
  const rows = await prisma.$transaction(tx => readOperationResource(tx, session, query),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  if (!rows || (query.id && rows.length === 0)) return notFound();
  return NextResponse.json({ items: rows.slice(0, 100), truncated: rows.length > 100 }, { headers: { 'Cache-Control': 'no-store' } });
});
