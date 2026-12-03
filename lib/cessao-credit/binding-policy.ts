import {stagingConfigAllowed} from './config-policy';
type Env=Readonly<Record<string,string|undefined>>;
export const CESSAO_PIPELINE_NAME='Cessão de Crédito';
export const CESSAO_STAGES=[
  {name:'Novo lead',color:'#64748B',outcome:'open'},
  {name:'Em atendimento',color:'#3B82F6',outcome:'open'},
  {name:'Proposta enviada',color:'#D97706',outcome:'open'},
  {name:'Aceitou proposta',color:'#16A34A',outcome:'open'},
  {name:'Contrato enviado',color:'#8B5CF6',outcome:'open'},
  {name:'Contrato assinado',color:'#059669',outcome:'won'},
  {name:'Pagamento realizado',color:'#15803D',outcome:'won'},
  {name:'Rejeitou proposta',color:'#DC2626',outcome:'lost'},
] as const;
// Proposal only. Never apply old last-stage-wins logic to these stages.
export function bindingDraftAllowed(env:Env,tenantId:string){
  return stagingConfigAllowed(env,tenantId)&&env.CESSAO_BINDING_DRAFT_ENABLED==='1';
}
const id=/^[a-zA-Z0-9_-]{1,128}$/;
export function parseBindingDraft(input:unknown){
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  const b=input as Record<string,unknown>;
  if(typeof b.expectedRevision!=='number'||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0||b.expectedRevision>=1_000_000_000)return null;
  if(b.action==='clear'&&Object.keys(b).sort().join(',')==='action,expectedRevision'&&b.expectedRevision>0)return {action:'clear' as const,expectedRevision:b.expectedRevision};
  if(b.action==='save'&&Object.keys(b).sort().join(',')==='action,expectedRevision,membershipId,whatsappConnectionId'&&
     typeof b.membershipId==='string'&&id.test(b.membershipId)&&typeof b.whatsappConnectionId==='string'&&id.test(b.whatsappConnectionId))return {action:'save' as const,expectedRevision:b.expectedRevision,membershipId:b.membershipId,whatsappConnectionId:b.whatsappConnectionId};
  return null;
}
export function eligibleDraftNumber(numberId:string,legacyId:string|null,usedCount:number){
  return !!legacyId&&numberId!==legacyId&&usedCount===0;
}
