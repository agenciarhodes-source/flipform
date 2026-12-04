// Read-only query contract. No portal selectors, remote calls or credentials.
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
export function gojusStatusIntent(text){
  if(typeof text!=='string'||text.length>4000)return false;
  const s=text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  return /\b(?:meu|minha|do meu|da minha)\s+(?:processo|caso|beneficio|pedido|requerimento)\b/.test(s)&&
    /\b(?:andamento|status|situacao|atualizacao|como (?:esta|anda)|novidade|resultado|consultar|verificar)\b/.test(s);
}
export function gojusAgentQueryAllowed(env,scope){
  if(!scope||env.GOJUS_AGENT_QUERY_REQUESTS_ENABLED!=='1'||env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||
    !/^flipform-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/.test(env.VERCEL_URL||'')||
    scope.tenantId!==env.GOJUS_AGENT_QUERY_TENANT_ID||!id(scope.tenantId)||!id(scope.agentId))return false;
  const expected=scope.channel==='whatsapp'?env.GOJUS_QUERY_CAMILA_AGENT_ID:scope.channel==='instagram'?env.GOJUS_QUERY_HELENA_AGENT_ID:null;
  return id(expected)&&scope.agentId===expected&&id(scope.conversationId)&&id(scope.messageId);
}
// A successful read requires a complete, exact match to the server-resolved CPF
// and previously verified remote case binding. Never trust a search result's
// position, free text or a status invented by the model.
export function interpretGoJusCaseRead(scope,raw,reviewedStatuses){
  const unavailable={state:'manual_required'};
  if(!scope||typeof scope.cpf!=='string'||!/^\d{11}$/.test(scope.cpf)||!id(scope.clientId)||!id(scope.caseId)||
     raw?.complete!==true||!Array.isArray(raw.matches)||raw.matches.length>50)return unavailable;
  if(raw.matches.length===0)return {state:'not_found'};
  if(raw.matches.length!==1)return unavailable;
  const row=raw.matches[0];
  if(!row||row.cpf!==scope.cpf||row.clientId!==scope.clientId||row.caseId!==scope.caseId||
     typeof row.status!=='string'||!Array.isArray(reviewedStatuses)||!reviewedStatuses.includes(row.status))return unavailable;
  return {state:'verified',status:row.status};
}
