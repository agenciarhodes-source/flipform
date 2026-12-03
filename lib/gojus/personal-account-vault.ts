import 'server-only';
import {Prisma} from '@prisma/client';
import {prisma} from '@/lib/prisma';
import {tenantHasFeature} from '@/lib/billing/tenant-features';
import {currentVaultKey,sealCredential} from '@/lib/universal-connectors/vault';
import {GOJUS_LOGIN_URL,personalAccountConfig,personalAccountScope,personalVaultBinding,accountMutation} from './personal-account-rules';
type Actor={tenantId:string;userId:string;role:string};
const serializable={isolationLevel:Prisma.TransactionIsolationLevel.Serializable} as const;
async function assertAccess(actor:Actor){
  if(actor.role!=='developer'||!actor.userId||!await tenantHasFeature(actor.tenantId,'gojus_robot'))throw Error('Unavailable');
}
function available(){
  if(!personalAccountConfig(process.env))return false;
  try{currentVaultKey();return true;}catch{return false;}
}
export async function personalAccountsView(actor:Actor){
  await assertAccess(actor);
  const members=await prisma.tenantUser.findMany({where:{tenantId:actor.tenantId,role:'agent',status:'active'},select:{id:true,tenantId:true,userId:true,role:true,status:true,user:{select:{name:true}}},orderBy:{id:'asc'},take:501});
  if(members.length>500)throw Error('Unavailable');
  const scopes=members.map(m=>personalAccountScope(actor.tenantId,m));
  const rows=await prisma.universalConnection.findMany({where:{tenantId:actor.tenantId,providerId:'gojus_browser',enabled:false,revokedAt:null,authMethod:{in:scopes.map(s=>s.authMethod)}},select:{authMethod:true,credential:{select:{updatedAt:true}}}});
  return {available:available(),url:GOJUS_LOGIN_URL,testAvailable:false,accounts:members.map((m,i)=>{
    const found=rows.filter(r=>r.authMethod===scopes[i]!.authMethod);
    const credential=found.length===1?found[0]!.credential:null;
    return {memberId:m.id,name:m.user.name,saved:!!credential,status:found.length>1?'conflict':credential?'saved':'not_configured',updatedAt:credential?.updatedAt.toISOString()||null};
  })};
}
export async function mutatePersonalAccount(actor:Actor,input:unknown){
  await assertAccess(actor);
  const parsed=accountMutation(input);
  if(!parsed||!available())throw Error('Unavailable');
  await prisma.$transaction(async tx=>{
    // Serialize changes to a given membership, including concurrent first saves.
    const locked=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM tenant_users WHERE tenant_id=${actor.tenantId} AND id=${parsed.memberId} FOR UPDATE`;
    if(locked.length!==1)throw Error('Unavailable');
    const member=await tx.tenantUser.findFirst({where:{id:parsed.memberId,tenantId:actor.tenantId,role:'agent',status:'active'},select:{id:true,tenantId:true,userId:true,role:true,status:true}});
    if(!member)throw Error('Unavailable');
    const where=personalAccountScope(actor.tenantId,member);
    const rows=await tx.universalConnection.findMany({where,select:{id:true},take:2});
    if(rows.length>1)throw Error('Unavailable');
    if(parsed.action==='remove'){
      if(rows.length!==1)throw Error('Unavailable');
      const id=rows[0]!.id;
      const result=await tx.universalConnection.updateMany({where:{...where,id},data:{revokedAt:new Date(),enabled:false}});
      if(result.count!==1)throw Error('Unavailable');
      await tx.universalConnectionCredential.deleteMany({where:{tenantId:actor.tenantId,connectionId:id}});
      await tx.universalConnectionAudit.create({data:{tenantId:actor.tenantId,connectionId:id,actorUserId:actor.userId,action:'gojus.personal_credential.revoked'}});
      return;
    }
    const row=rows[0]||await tx.universalConnection.create({data:{tenantId:where.tenantId,providerId:where.providerId,authMethod:where.authMethod,enabled:false},select:{id:true}});
    const envelope=sealCredential(JSON.stringify(parsed.login),personalVaultBinding(actor.tenantId,member,row.id),currentVaultKey());
    await tx.universalConnectionCredential.upsert({where:{tenantId_connectionId:{tenantId:actor.tenantId,connectionId:row.id}},create:{tenantId:actor.tenantId,connectionId:row.id,...envelope},update:envelope});
    await tx.universalConnectionAudit.create({data:{tenantId:actor.tenantId,connectionId:row.id,actorUserId:actor.userId,action:'gojus.personal_credential.saved'}});
  },serializable);
  return personalAccountsView(actor);
}
