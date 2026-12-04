import 'server-only';
import {createHash} from 'node:crypto';
import {Prisma} from '@prisma/client';
import {prisma} from '@/lib/prisma';
import {tenantHasFeature} from '@/lib/billing/tenant-features';
import {gojusAgentQueryAllowed,gojusStatusIntent} from './agent-query-policy.mjs';

type Scope={tenantId:string;agentId:string;conversationId:string;messageId:string;channel:'whatsapp'|'instagram'};
const action='gojus.query_request.created';
const title='GoJus — verificar andamento do processo';
const description='Solicitação de andamento recebida pela IA. Confirmar identidade e vínculo do cliente antes de consultar. Não informar status sem evidência.';
const note='Solicitação de andamento GoJus: não houve consulta externa confirmada. Não invente status, não confirme a existência de processo, não peça senha nem exponha CPF. Informe apenas que a verificação exige confirmação da equipe.';
export async function requestGoJusAgentQuery(scope:Scope){
  if(!gojusAgentQueryAllowed(process.env,scope))return '';
  try{
    const msg=await prisma.message.findFirst({where:{tenantId:scope.tenantId,conversationId:scope.conversationId,id:scope.messageId,channel:scope.channel,provider:'meta',direction:'inbound',type:'text'},select:{text:true}});
    if(!gojusStatusIntent(msg?.text))return '';
    if(!await tenantHasFeature(scope.tenantId,'gojus_personal_accounts')||!await tenantHasFeature(scope.tenantId,'lead_cpf'))return note;
    // Queue only; does not decrypt CPF, authorize browser execution or disclose a result.
    // The same conversation has at most one pending request. Human review is the safe fallback.
    await prisma.$transaction(async tx=>{
      const lock='gojus-query-request:'+scope.tenantId+':'+scope.conversationId;
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${lock}))`);
      const [conversation,agent]=await Promise.all([
        tx.conversation.findFirst({where:{id:scope.conversationId,tenantId:scope.tenantId,provider:'meta',channel:scope.channel,aiPausedAt:null},select:{leadId:true,assignedTo:true,lead:{select:{id:true,tenantId:true,assignedTo:true}},tenant:{select:{status:true,plan:{select:{canUseTasks:true}}}}}}),
        tx.flipAiAgent.findFirst({where:{id:scope.agentId,tenantId:scope.tenantId,status:'published'},select:{id:true}})
      ]);
      const lead=conversation?.lead;
      if(!agent||!lead||lead.tenantId!==scope.tenantId||lead.id!==conversation?.leadId||conversation.tenant.status!=='active'||conversation.tenant.plan?.canUseTasks!==true||!lead.assignedTo||(conversation.assignedTo&&conversation.assignedTo!==lead.assignedTo))return;
      const member=await tx.tenantUser.findFirst({where:{tenantId:scope.tenantId,userId:lead.assignedTo,status:'active'},select:{userId:true}});
      if(!member)return;
      const last=await tx.auditLog.findMany({where:{tenantId:scope.tenantId,entityType:'conversation',entityId:scope.conversationId,action},orderBy:{createdAt:'desc'},take:20,select:{metadata:true}});
      const ids=last.flatMap(a=>{const m=a.metadata;if(!m||typeof m!=='object'||Array.isArray(m))return [];return typeof m.taskId==='string'?[m.taskId]:[];});
      if(ids.length&&await tx.task.findFirst({where:{id:{in:ids},tenantId:scope.tenantId,leadId:lead.id,status:{in:['pending','overdue']}},select:{id:true}}))return;
      const taskId=createHash('sha256').update(JSON.stringify(['gojus-query-request:v1',scope.tenantId,scope.conversationId,scope.messageId])).digest('hex');
      const existing=await tx.task.findUnique({where:{id:taskId},select:{id:true}});
      if(existing)return;
      await tx.task.create({data:{id:taskId,tenantId:scope.tenantId,leadId:lead.id,assignedTo:member.userId,createdBy:null,title,description,status:'pending',priority:'medium',dueDate:null}});
      await tx.auditLog.create({data:{tenantId:scope.tenantId,userId:null,entityType:'conversation',entityId:scope.conversationId,action,metadata:{taskId,agentId:scope.agentId,messageId:scope.messageId,leadId:lead.id,mode:'manual_review',externalQuery:false}}});
    });
    return note;
  }catch{return note;}
}
