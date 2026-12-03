import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { loadQaOperationScope } from './qa-read';
import { operationQaAllowed } from './qa-read-policy';
import type { ScopeIdentity } from './stored-scope';
import type { OperationScope } from './policy';

/** Adapters for the existing list endpoints. Inactive outside disposable local QA. */
export async function operationListScope(identity: ScopeIdentity, hostname: string): Promise<OperationScope | undefined> {
  if (!operationQaAllowed(process.env, hostname)) return undefined;
  // In QA mode every unrecognized identity is denied; do not fall back to tenant-wide access.
  const loaded = await prisma.$transaction(tx => loadQaOperationScope(tx, identity),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return loaded?.scope ?? { kind: 'deny', tenantId: identity.tenantId };
}

export function operationNumberVisible(scope: OperationScope | undefined, numberId: string): boolean {
  if (!scope) return true;
  if (scope.kind === 'deny') return false;
  if (scope.kind === 'restricted') return scope.allowed.some(op => op.whatsappConnectionId === numberId);
  if (scope.kind === 'commercial') return !scope.reserved.some(op => op.whatsappConnectionId === numberId);
  return true;
}
