import type { Prisma } from '@prisma/client';
import { can, getLeadScopeForRole } from '../rbac';
import { loadQaOperationScope } from './qa-read';
import { operationPipelineWhere, operationLeadWhere } from './policy';
import type { ScopeIdentity } from './stored-scope';

/** Local QA only. No financial amounts or personal data. Caller must use one transaction. */
export async function readOperationMetrics(tx:Prisma.TransactionClient,identity:ScopeIdentity){
  if(!can(identity.role,'DASHBOARD_VIEW'))return null;
  const loaded=await loadQaOperationScope(tx,identity);
  if(!loaded)return null;
  const {scope}=loaded;
  const tenantId=identity.tenantId;
  const pipelines=await tx.pipeline.findMany({
    where:{AND:[operationPipelineWhere(scope),{isArchived:false}]},
    select:{id:true,name:true},orderBy:{id:'asc'},take:101,
  });
  if(pipelines.length>100)throw Error('QA_METRICS_LIMIT');
  const groups=await tx.lead.groupBy({
    by:['pipelineId','status'],
    where:{AND:[operationLeadWhere(scope),getLeadScopeForRole(identity),{
      pipeline:{tenantId,isArchived:false},
      pipelineId:{in:pipelines.map(p=>p.id)},
      stage:{pipeline:{tenantId}},
    }]},
    _count:{_all:true},
  });
  const counts=pipelines.map(p=>{
    const rows=groups.filter(g=>g.pipelineId===p.id);
    return {pipelineId:p.id,name:p.name,total:rows.reduce((n,g)=>n+g._count._all,0),
      open:rows.filter(g=>g.status==='open').reduce((n,g)=>n+g._count._all,0),
      won:rows.filter(g=>g.status==='won').reduce((n,g)=>n+g._count._all,0),
      lost:rows.filter(g=>g.status==='lost').reduce((n,g)=>n+g._count._all,0)};
  });
  // Statuses are the stored legacy lead status, not validated Cessao contract or payment events.
  return {pipelines:counts,totalLeads:counts.reduce((n,p)=>n+p.total,0),qaProjection:true as const};
}
