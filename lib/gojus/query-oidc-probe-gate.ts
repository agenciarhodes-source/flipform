import 'server-only';
import {prisma} from '@/lib/prisma';
// Dedicated temporary probe grant, not a normal production entitlement.
export async function queryOidcProbeAllowed(tenantId:string){
  const now=new Date();
  const tenant=await prisma.tenant.findFirst({where:{id:tenantId,status:'active'},select:{id:true}});
  if(!tenant)return false;
  const grants=await prisma.tenantEntitlementGrant.findMany({where:{tenantId,feature:'gojus_robot',reason:'gojus-oidc-probe-v1',enabled:true,revokedAt:null,startsAt:{lte:now},expiresAt:{gt:now}},select:{approvedBy:true}});
  return grants.some(g=>g.approvedBy.trim().length>0);
}
