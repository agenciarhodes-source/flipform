import bcrypt from 'bcryptjs';
import { Prisma, PrismaClient } from '@prisma/client';
import { CESSAO_QA_TENANT_ID, dedicatedCessaoDatabaseAllowed } from '../lib/cessao-credit/staging-target';

// Local operator only. Never execute as a deployment/build hook.
async function main(){
  if(process.env.VERCEL||process.env.CI||process.env.NODE_ENV==='production'||
    process.env.CESSAO_BOOTSTRAP_CONFIRM!==CESSAO_QA_TENANT_ID||
    !dedicatedCessaoDatabaseAllowed(process.env))throw Error('BOOTSTRAP_TARGET_DENIED');
  const ownerPassword=process.env.CESSAO_QA_OWNER_PASSWORD||'';
  const developerPassword=process.env.CESSAO_QA_DEVELOPER_PASSWORD||'';
  const valid=(s:string)=>Buffer.byteLength(s,'utf8')>=16&&Buffer.byteLength(s,'utf8')<=72;
  if(!valid(ownerPassword)||!valid(developerPassword)||ownerPassword===developerPassword)throw Error('BOOTSTRAP_PASSWORD_DENIED');
  const [ownerHash,developerHash]=await Promise.all([bcrypt.hash(ownerPassword,10),bcrypt.hash(developerPassword,10)]);
  const db=new PrismaClient({log:[]});
  try{
    await db.$transaction(async tx=>{
      const target=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenants WHERE id=${CESSAO_QA_TENANT_ID} AND slug='cc03-qa-cessao-homologation' AND status='active' FOR UPDATE`;
      if(target.length!==1||await tx.tenant.count()!==1||await tx.user.count()!==0||
        await tx.tenantUser.count()!==0||await tx.allowedUser.count()!==0||
        await tx.developerTenantGrant.count()!==0||await tx.tenantEntitlementGrant.count()!==0||
        await tx.lead.count()!==0||await tx.universalConnection.count()!==0)throw Error('BOOTSTRAP_NOT_EMPTY');
      const owner=await tx.user.create({data:{name:'QA Cessao Owner',email:'cessao-owner@example.invalid',passwordHash:ownerHash}});
      const developer=await tx.user.create({data:{name:'QA Cessao Developer',email:'cessao-developer@example.invalid',passwordHash:developerHash,globalRole:'developer_account'}});
      for(const [user,role] of [[owner,'owner'],[developer,'viewer']] as const){
        await tx.tenantUser.create({data:{tenantId:CESSAO_QA_TENANT_ID,userId:user.id,role,status:'active'}});
        await tx.allowedUser.create({data:{tenantId:CESSAO_QA_TENANT_ID,email:user.email,role,active:true,status:'active',source:role==='viewer'?'developer_grant':'admin',invitedBy:owner.id,acceptedAt:new Date()}});
      }
      await tx.developerTenantGrant.create({data:{tenantId:CESSAO_QA_TENANT_ID,userId:developer.id,grantedById:owner.id}});
      const startsAt=new Date();
      await tx.tenantEntitlementGrant.create({data:{tenantId:CESSAO_QA_TENANT_ID,feature:'cessao_credit_config',enabled:true,approvedBy:owner.id,reason:'Homologacao isolada autorizada pelo operador',startsAt,expiresAt:new Date(startsAt.getTime()+48*60*60*1000)}});
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    console.log('CESSAO_QA_BOOTSTRAP_OK; MFA enrollment and controlled UI remain required.');
  }finally{await db.$disconnect();}
}
main().catch(()=>{console.error('CESSAO_QA_BOOTSTRAP_DENIED_OR_FAILED');process.exitCode=1;});
