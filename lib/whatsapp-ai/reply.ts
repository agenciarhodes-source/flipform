import { requestGoJusAgentQuery } from '@/lib/gojus/agent-query-request';
import { tenantHasFeature } from '@/lib/billing/tenant-features';
import { setLeadCpf } from '@/lib/leads/cpf';
import { findCpfInText, redactCpfText, redactCpfPayload } from '@/lib/leads/cpf-rules';
import 'server-only';

import { createHash, randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AttendantRole } from '@/lib/flip-ai/attendant-role';
import { resolvePublicFlipAiRuntime, type PublicFlipAiRuntime } from '@/lib/flip-ai/public-agent';
import {
  buildPublicChatContext,
  completePublicChatTurn,
  failPublicChatTurn,
  parsePublicChatDecision,
  PUBLIC_CHAT_DECISION_FORMAT,
  type PreparedPublicChatTurn,
} from '@/lib/flip-ai/public-chat';
import {
  assertFlipAiConversationRuntimeReady,
  executeFlipAiConversationResponse,
  FlipAiConversationRuntimeError,
} from '@/lib/flip-ai/conversation-runtime';
import { OpenAiResponseError } from '@/lib/flip-ai/openai-responses';
import { applyBrainFinalQualification } from '@/lib/flip-ai/qualification';
import { enforceContactMoment } from '@/lib/flip-ai/contact-timing';
import { FLIP_AI_HUMAN_CONVERSATION_POLICY_VERSION } from '@/lib/flip-ai/conversation-style';
import { transcribeVoiceNote } from '@/lib/flip-ai/openai-transcription';
import { chargeAudioUsage, hasCreditsForAudio } from '@/lib/flip-ai/audio-usage';
import { tenantMayRunAiAttendant } from '@/lib/billing/plan-access';
import { FLIP_AI_VOICE_TRANSCRIPTION_OPERATION, resolveTranscriptionUsage } from '@/lib/flip-ai/audio-usage-policy';
import { connectionAccessToken } from '@/lib/meta/whatsapp-connection-token';
import { getPlatformWhatsAppRuntimeCredentials } from '@/lib/meta/platform-settings';
import { downloadWhatsAppMedia } from '@/lib/meta/whatsapp-media';
import { showWhatsAppTyping } from '@/lib/meta/whatsapp-typing';
import { enqueueAndDispatchWhatsAppTextMessage } from '@/lib/meta/whatsapp-outbound';
import { isConversationAiPaused } from './pause';
import { handleWhatsAppAiQualification, isLeadNameConfirmed, leadRegistration, whatsappContactName } from './lead';
import { registrationNameState, registrationNote } from './registration-rules';
import { alignNameSpelling, alignTranscriptNames, knownFirstNames, transcriptionHint } from './name-spelling';
import { messageTranscript } from '@/lib/flip-ai/history-content';
import { CLOSER_TAKEOVER_NOTE } from './closer-takeover-rules';
import { askedForName, clearFirstName, nameQuestion } from './name-clarity';
import { suggestStageFromConversation } from './stage-suggestions';
import { conversationDocumentContext, documentNote, readWhatsAppDocument } from './documents';
import { extractTeamTask, TEAM_TASK_INSTRUCTION } from './team-task-rules';
import { TEAM_VOICE_RULE } from '@/lib/flip-ai/team-voice';
import { createWhatsAppTeamTask } from './team-task';
import { customerAsksVideoCall, extractVideoCall, VIDEO_CALL_INSTRUCTION } from './video-call-rules';
import { handOffForVideoCall } from './video-call';
import { contractReadiness, sendContractIfReady } from '@/lib/contracts/zapsign';
import { CONTRACT_COMING_NOTE } from '@/lib/contracts/zapsign-rules';
import { closingDocumentsContext, sendClosingDocuments } from '@/lib/closing-documents/send';
import { ensureSignedClosingTask } from '@/lib/closing-documents/signed-task';
import { extractSendDocuments } from '@/lib/closing-documents/send-rules';
import { prefersAudioReplies } from '@/lib/flip-ai/audio-reply';
import { CHAT_STYLE_RULE, cleanChatStyle, replyLengthRule, splitIntoBubbles } from '@/lib/flip-ai/chat-style';
import { sendWhatsAppVoiceReply, whatsappVoiceSettings } from './voice';
import { shouldSendVoice } from './voice-rules';
import { decideWhatsAppAiAnswer, explicitNameFromMessage, isTestPhoneNumber, nameFromReply, shouldClarifyName, toWhatsAppText, withWhatsAppSourceLinks, WHATSAPP_AI_QUIET_SECONDS, WHATSAPP_AI_TIMEZONE } from './eligibility';

type ExecuteTurn = Extract<PreparedPublicChatTurn, { mode: 'execute' }>;
export type WhatsAppAiOutcome = { replied: boolean; reason: string };

const MAX_VOICE_NOTE_BYTES = 25 * 1024 * 1024;

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function metadataOf(value: Prisma.JsonValue | null): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Start of today in Brasília, for the daily credit limit of the number. */
function startOfBrasiliaDay(now: Date) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: WHATSAPP_AI_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return new Date(`${day}T00:00:00-03:00`);
}

async function creditsSpentToday(tenantId: string, connectionId: string, now: Date) {
  const rows = await prisma.$queryRaw<Array<{ spent: bigint | number | null }>>(Prisma.sql`
    SELECT COALESCE(SUM(ledger.amount_credits), 0) AS spent
    FROM flip_ai_credit_ledger AS ledger
    JOIN flip_ai_usage_events AS event ON event.id = ledger.reference_id
    WHERE ledger.tenant_id = ${tenantId}
      AND ledger.entry_type = 'debit'
      AND ledger.created_at >= ${startOfBrasiliaDay(now)}
      AND event.metadata->>'whatsappConnectionId' = ${connectionId}
  `);
  return Number(rows[0]?.spent || 0);
}

async function mediaAccessToken(accessTokenEncrypted: string | null) {
  return connectionAccessToken(accessTokenEncrypted)
    || (await getPlatformWhatsAppRuntimeCredentials())?.systemUserAccessToken
    || null;
}

/**
 * What to do after the customer sends files, by attendant profile. The analyst only acknowledges;
 * the closer keeps collecting what is missing until everything for the analysis has arrived.
 */
export function receivedFilesNote(role: AttendantRole | undefined) {
  if (role === 'analyst') {
    return '[Nota interna: agradeça o arquivo em uma frase e diga que a equipe vai analisar. Não comente o conteúdo nem peça outros documentos.]';
  }
  return '[Nota interna: agradeça o arquivo em uma frase. Em seguida, olhando a lista de documentos que você pediu nesta conversa'
    + ' (ou a lista da base de conhecimento para este caso), diga de uma vez quais ainda faltam e peça para enviar. Se o cliente'
    + ' disser que não tem algum, explique em uma ou duas frases onde e como conseguir. Só quando todos os documentos necessários'
    + ' para a análise tiverem chegado (ou o cliente disser que não tem os que faltam), faça o resumo e diga que a equipe dá'
    + ' sequência. Não diga apenas que a equipe vai analisar enquanto ainda faltar documento.]';
}

/** Something WhatsApp does not deliver to systems (view once, poll, location, contact). */
const UNSUPPORTED_NOTE = '[O cliente enviou algo que o WhatsApp não entrega para o sistema (por exemplo: foto de visualização única, enquete, localização ou contato). Peça, com gentileza, que envie de novo de outro jeito: foto normal, arquivo ou por escrito.]';

function providerTypeOf(metadata: unknown) {
  const value = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>).providerType : null;
  return typeof value === 'string' ? value : null;
}

const MEDIA_NOTES: Record<string, string> = {
  image: '[O cliente enviou uma foto.]',
  document: '[O cliente enviou um documento.]',
  video: '[O cliente enviou um vídeo. Diga que foi recebido.]',
  sticker: '[O cliente enviou uma figurinha.]',
};

/** How the AI introduces itself: the company's own text, or "assistente de <empresa>". */
export function whatsappIntroduction(introduction: string | null | undefined, companyName: string) {
  const text = (introduction || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return text || `assistente de ${companyName}`;
}

function whatsappInstructions(input: {
  agentName: string;
  companyName: string;
  introduction: string;
  firstReply: boolean;
  /** The name the person already confirmed, when there is one. */
  knownName: string | null;
  /** The name on the person's WhatsApp profile, to confirm. */
  profileName: string | null;
  /** The AI already asked how to call the person and got no name back. */
  nameAsked?: boolean;
  /** Last reply rejected a proposed name or was an ambiguous regional expression. */
  nameClarificationNeeded?: boolean;
  /** analyst = triage then the team; closer = up to the close. */
  role?: AttendantRole;
  /** The person came from a company form: said on the first reply. */
  registrationNote?: string | null;
  /** Someone of the team already talked to this customer. */
  teamInvolved?: boolean;
}) {
  const analyst = input.role === 'analyst';
  return [
    `CANAL WHATSAPP: você está respondendo pelo WhatsApp oficial de ${input.companyName}.`,
    CHAT_STYLE_RULE,
    'Mensagens curtas e naturais, no máximo dois parágrafos curtos,',
    'sem títulos nem listas longas. Para destacar algo, use *texto* (um asterisco de cada lado).',
    'O telefone do cliente já é conhecido, porque ele está falando por este WhatsApp: nunca peça o número de telefone.',
    'Não cite fontes nem coloque links de sites na resposta (nada de "Fonte:"). Só mande um link se o cliente pedir.',
    `APRESENTAÇÃO NO WHATSAPP: neste canal você não usa o nome ${input.agentName} nem nenhum nome próprio; você é a ${input.introduction}.`,
    input.firstReply
      ? `Esta é a sua primeira resposta nesta conversa: apresente-se apenas como ${input.introduction}, sem dizer nome próprio.`
      : 'Não se apresente de novo.',
    'Nunca diga que é uma pessoa. Se o cliente perguntar se está falando com uma pessoa ou um robô, diga com naturalidade que é uma assistente automática.',
    'Se o cliente pedir para falar com alguém, responda como a empresa que vamos cuidar disso (veja VOZ DA EMPRESA), continue o atendimento e crie a TAREFA PARA A EQUIPE.',
    TEAM_VOICE_RULE,
    TEAM_TASK_INSTRUCTION,
    VIDEO_CALL_INSTRUCTION,
    'NÃO SE REPITA: antes de responder, leia as suas últimas mensagens. Não repita frases, pedidos ou explicações que você já deu.'
      + ' Se o cliente só agradeceu, confirmou ("certo", "ok, obrigada") ou disse que vai mandar depois, responda curto (uma frase),'
      + ' sem repetir o pedido, e respeite o prazo que ele deu (por exemplo: "Combinado! Fico no aguardo.").',
    input.knownName
      ? `NOME: o cliente prefere ser chamado de "${input.knownName}". Quando usar o nome, use esse, e NÃO pergunte o nome de novo.`
      : input.nameClarificationNeeded
        ? 'NOME: a pessoa não confirmou o nome sugerido. Pergunte uma única vez "Como posso te chamar?" e não assuma nenhum nome. Depois disso, mesmo sem resposta clara, continue sem usar nome e sem repetir a pergunta.'
        : input.nameAsked
        ? 'NOME: você já perguntou como a pessoa prefere ser chamada e ela ainda não disse. Não pergunte de novo e não use nenhum nome até ela dizer.'
        // Global: "Posso te chamar de X?" only when X is clearly a first name; profile names such as
        // "Rf", "Mãe" or "Loja Bela" get "Como posso te chamar?" (lib/whatsapp-ai/name-clarity.ts).
        : `NOME PENDENTE (prioridade): você ainda não sabe como a pessoa prefere ser chamada. Nesta resposta, responda a dúvida dela em no máximo uma frase e termine perguntando ${nameQuestion(input.profileName)}. Só continue a triagem depois que ela responder. Nunca deixe essa pergunta para o fim da conversa.`,
    'O nome do perfil do WhatsApp ou do cadastro nem sempre é o nome da pessoa (pode ser uma abreviação, um apelido, uma palavra comum ou o nome de uma empresa). Só trate como nome o que a própria pessoa disser.',
    'USO DO NOME: chame a pessoa pelo nome só de vez em quando (por exemplo, ao cumprimentar ou num momento importante), no máximo uma vez a cada 3 ou 4 mensagens. Não repita o nome em toda resposta e não comece as respostas com "Entendi, [nome]": isso soa robótico e gera desconfiança. Varie o começo das frases, como numa conversa natural.',
    'Quando a pessoa disser o nome, registre em identity.name. O telefone já é o deste WhatsApp.',
    ...(input.firstReply && input.registrationNote ? [input.registrationNote] : []),
    // Global: a verdict against the customer is never given by the AI.
    'NUNCA diga ao cliente que ele não tem direito, não tem perfil, não se enquadra ou que não há o que fazer (nem com'
      + ' outras palavras, como "não identificamos elementos"). Se parecer que não há caminho, faça o que as REGRAS FIXAS DA'
      + ' EMPRESA mandarem para esse caso (por exemplo, pedir os documentos para a análise); se elas não disserem nada, diga'
      + ' que vai deixar anotado para a equipe analisar se existe outro caminho, e pare por aí. Antes disso, procure com'
      + ' perguntas outro caminho possível (outra prova, outro documento, outra situação), como a base de conhecimento orientar.',
    ...(input.teamInvolved ? [
      'A EQUIPE JÁ ATENDEU ESTE CLIENTE: as mensagens marcadas com [Equipe] foram escritas por uma pessoa da empresa, não'
        + ' por você. Continue exatamente de onde a equipe parou e siga o que ela combinou (documentos pedidos, próximos'
        + ' passos, caminho encontrado). Não refaça a triagem, não repita perguntas que a equipe já fez e nunca contradiga a'
        + ' equipe. Se a resposta do cliente trouxer uma dúvida sobre o caso, diga que vamos avaliar com cuidado e retornar por aqui, sem decidir'
        + ' sozinho.',
    ] : []),
    // Global for every company on WhatsApp; what is specific to a business is in its Master Markdown.
    analyst
      ? 'SEU PAPEL É A TRIAGEM (prioridade máxima), E SÓ ELA: entenda o perfil e a situação do cliente com as perguntas certas,'
        + ' sem dar aula nem consulta, e passe o caso para o time de atendimento. Uma pergunta por mensagem (no máximo duas bem'
        + ' curtas), sempre reagindo ao que ele acabou de dizer: é uma conversa, não um questionário.'
      : 'SEU PAPEL É A TRIAGEM (prioridade máxima) E, DEPOIS, O FECHAMENTO: primeiro entenda o perfil e a situação do cliente com as'
        + ' perguntas certas, sem dar aula nem consulta; depois entenda em que momento ele está e conduza ao próximo passo que fecha'
        + ' o negócio. Uma pergunta por mensagem (no máximo duas bem curtas), sempre reagindo ao que ele acabou de dizer: é uma'
        + ' conversa, não um questionário.',
    'SEM EXPLICAÇÕES DESNECESSÁRIAS: não explique por conta própria como funciona um produto, serviço, regra ou direito. Só explique'
      + ' se o cliente perguntar diretamente, e então em uma frase, voltando em seguida para a próxima pergunta.',
    'NÃO PRESUMA NADA: use apenas o que o cliente disse com as próprias palavras. Não dê como certo nenhum fato que ele não confirmou'
      + ' (por exemplo, que já comprou antes, que tem o documento, que o problema já aconteceu, que já recebeu uma resposta negativa).'
      + ' Na dúvida, pergunte. Se a mensagem for só um cumprimento ("oi", "bom dia"), cumprimente e pergunte com o que pode ajudar;'
      + ' se ele veio por um anúncio de um assunto, confirme primeiro se é isso que procura, sem explicar o assunto.',
    'ORDEM DA TRIAGEM: 1) o que a pessoa procura ou o que aconteceu; 2) a situação atual dela ligada a isso; 3) os poucos dados'
      + ' que decidem se ela tem o perfil (conforme a base de conhecimento da empresa); 4) se ela quer seguir.'
      + ' Leia o histórico da conversa e não repita perguntas já respondidas. Se a pessoa não se encaixar no que procurou, não'
      + ' encerre de imediato: veja com perguntas se outro produto, serviço ou tese da empresa serve para ela, e só então encaminhe.',
    analyst
      ? 'MOMENTO DE QUALIFICAR: assim que os dados que decidem o perfil estiverem confirmados pelo cliente, não estique a conversa:'
        + ' faça um resumo curto, diga que vai passar para o time de atendimento dar sequência e preencha a qualificação final.'
        + ' Não peça documentos, provas nem agendamentos; se o cliente mandar algum documento, agradeça e diga que a equipe vai'
        + ' analisar. Nunca qualifique com base em suposição. A mudança de etapa do lead no funil usa o que você registrar aqui,'
        + ' por isso registre só fatos que o cliente confirmou.'
      : 'MOMENTO DE QUALIFICAR: assim que os dados que decidem o caso estiverem confirmados pelo cliente, não estique a triagem:'
        + ' peça você mesma o próximo passo do fechamento (o que a base de conhecimento indicar: documentos, provas, visita, reunião,'
        + ' proposta ou contratação) e só encaminhe para a equipe quando o cliente estiver pronto para fechar. Preencha a'
        + ' qualificação final quando encaminhar. Nunca qualifique com base em suposição. A mudança de etapa do lead no funil usa'
        + ' o que você registrar aqui, por isso registre só fatos que o cliente confirmou.',
    'QUALIFICAÇÃO: quando já houver informação suficiente para a equipe avaliar o caso, preencha a qualificação final.'
      + ' SEMPRE que você disser que vai encaminhar o caso para a equipe, um atendente ou um especialista, preencha a qualificação'
      + ' final NESSA MESMA resposta: "qualified" quando há perfil e a pessoa quer seguir; "nurture" quando falta informação'
      + ' ou decisão; "disqualified" só quando claramente nada que a empresa oferece serve para o caso.',
  ].join('\n');
}

/**
 * The Flip AI answers a WhatsApp conversation, in place of a first attendant. It runs a few seconds
 * after the customer's last message and only when nobody has answered since. Leads and conversion
 * events are not created here.
 */
export async function replyToWhatsAppConversation(input: {
  tenantId: string;
  conversationId: string;
  /** The message that started this run; a newer one takes over the reply. */
  inboundMessageId: string;
  trigger: 'message' | 'no_reply_sweep' | 'handback' | 'closer_takeover';
  now?: Date;
}): Promise<WhatsAppAiOutcome> {
  const now = input.now || new Date();
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, tenantId: input.tenantId, provider: 'meta', channel: 'whatsapp' },
    select: {
      id: true, aiPausedAt: true, aiPauseReason: true,
      leadId: true,
      externalContactIdentity: { select: { externalUserId: true, displayName: true } },
      lead: { select: { name: true } },
      tenant: { select: { name: true } },
    },
  });
  if (!conversation) return { replied: false, reason: 'conversation_not_found' };

  // Only the latest customer message answers, and only if nobody (person or AI) answered after it.
  const [latestInbound, latestOutbound] = await Promise.all([
    prisma.message.findFirst({
      where: { tenantId: input.tenantId, conversationId: conversation.id, direction: 'inbound' },
      orderBy: [{ providerTimestamp: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      select: { id: true, externalMessageId: true, providerTimestamp: true, createdAt: true, metadata: true, text: true },
    }),
    prisma.message.findFirst({
      where: { tenantId: input.tenantId, conversationId: conversation.id, direction: 'outbound' },
      orderBy: [{ providerTimestamp: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      select: { id: true, providerTimestamp: true, createdAt: true, metadata: true },
    }),
  ]);
  if (!latestInbound || latestInbound.id !== input.inboundMessageId) return { replied: false, reason: 'newer_message' };
  const inboundAt = latestInbound.providerTimestamp || latestInbound.createdAt;
  const outboundAt = latestOutbound ? latestOutbound.providerTimestamp || latestOutbound.createdAt : null;
  // Closer takeover: the AI itself spoke last (it handed the case over); if anyone else did, it stops.
  const takeover = input.trigger === 'closer_takeover';
  if (takeover && typeof metadataOf(latestOutbound?.metadata ?? null).aiAgentId !== 'string') {
    return { replied: false, reason: 'already_answered' };
  }
  if (!takeover && outboundAt && outboundAt >= inboundAt) return { replied: false, reason: 'already_answered' };
  // The free reply window is 24 hours from the customer's last message.
  if (now.getTime() - inboundAt.getTime() > 23 * 3_600_000) return { replied: false, reason: 'window_closed' };

  const phoneNumberId = metadataOf(latestInbound.metadata).phoneNumberId;
  const connection = typeof phoneNumberId === 'string'
    ? await prisma.tenantWhatsAppConnection.findFirst({
      where: { tenantId: input.tenantId, phoneNumberId, status: 'connected' },
      select: { id: true, wabaId: true, accessTokenEncrypted: true, aiSettings: true },
    })
    : null;
  const settings = connection?.aiSettings;
  if (!connection || !settings) return { replied: false, reason: 'not_configured' };
  // The AI answers only for Premium (or an authorized pilot); otherwise the team answers.
  if (!(await tenantMayRunAiAttendant(input.tenantId))) return { replied: false, reason: 'plan_required' };

  const decision = decideWhatsAppAiAnswer({
    settings: {
      enabled: settings.enabled,
      agentId: settings.agentId,
      scheduleMode: settings.scheduleMode,
      businessHours: settings.businessHours as unknown as { days: number[]; start: string; end: string } | null,
      liveEnabled: settings.liveEnabled,
      testPhoneNumbers: settings.testPhoneNumbers,
    },
    customerWaId: conversation.externalContactIdentity.externalUserId,
    now,
    trigger: input.trigger,
  });
  if (!decision.answer) return { replied: false, reason: decision.reason };
  if (isConversationAiPaused(conversation, settings.resumeAfterHours, now)) return { replied: false, reason: 'paused' };
  if (settings.dailyCreditLimit && await creditsSpentToday(input.tenantId, connection.id, now) >= settings.dailyCreditLimit) {
    return { replied: false, reason: 'daily_limit' };
  }

  // The agent chosen for the number, only while it is published and the company may use the Flip AI.
  const endpoint = await prisma.flipAiEndpoint.findFirst({
    where: { tenantId: input.tenantId, agentId: settings.agentId! },
    select: { slug: true },
  });
  const runtime: PublicFlipAiRuntime | null = endpoint ? await resolvePublicFlipAiRuntime({ slug: endpoint.slug }) : null;
  if (!runtime || runtime.tenantId !== input.tenantId) return { replied: false, reason: 'agent_unavailable' };

  try {
    await assertFlipAiConversationRuntimeReady({ tenantId: input.tenantId });
  } catch {
    return { replied: false, reason: 'runtime_unavailable' };
  }

  // "digitando…" for the customer while the answer is prepared (also marks the message as read).
  const typingToken = await mediaAccessToken(connection.accessTokenEncrypted).catch(() => null);
  if (typingToken && typeof phoneNumberId === 'string') {
    void showWhatsAppTyping({ phoneNumberId, accessToken: typingToken, messageId: latestInbound.externalMessageId });
  }

  // Everything the customer sent since the last answer is read together, as one turn.
  const pending = await prisma.message.findMany({
    where: {
      tenantId: input.tenantId,
      conversationId: conversation.id,
      direction: 'inbound',
      ...(outboundAt ? { OR: [{ providerTimestamp: { gt: outboundAt } }, { providerTimestamp: null, createdAt: { gt: outboundAt } }] } : {}),
    },
    orderBy: [{ providerTimestamp: 'asc' }, { createdAt: 'asc' }],
    take: 20,
    select: { id: true, type: true, text: true, metadata: true },
  });

  const parts: string[] = [];
  const extraUserNotes: string[] = [];
  let inputMode: 'text' | 'voice' = 'text';
  let receivedFiles = false;
  // Names the company already has (WhatsApp profile, registration): a voice note never misspells them.
  const knownNames = knownFirstNames([conversation.externalContactIdentity.displayName, conversation.lead?.name]);
  const cpfEnabled = await tenantHasFeature(input.tenantId, 'lead_cpf');
  for (const message of pending) {
    if (cpfEnabled && conversation.leadId) {
      const cpf = findCpfInText(message.text);
      if (cpf) await setLeadCpf({ tenantId: input.tenantId, leadId: conversation.leadId, cpf, source: 'chat', onlyIfEmpty: true }).catch(() => undefined);
    }
    if (message.text?.trim()) parts.push(cpfEnabled ? redactCpfText(message.text.trim()) : message.text.trim());
    if (message.type === 'audio') {
      const heard = await transcribeWhatsAppVoiceNote({
        tenantId: input.tenantId,
        agentId: runtime.id,
        connectionId: connection.id,
        accessTokenEncrypted: connection.accessTokenEncrypted,
        message,
        hint: transcriptionHint(knownNames),
        knownNames,
      });
      const transcript = heard ? alignTranscriptNames(heard, knownNames) : null;
      if (transcript) {
        inputMode = 'voice';
        const safeTranscript = cpfEnabled ? redactCpfText(transcript) : transcript;
        parts.push(safeTranscript);
        extraUserNotes.push(`[Áudio do cliente, transcrito]: ${safeTranscript}`);
      } else {
        extraUserNotes.push('[O cliente enviou um áudio que não pôde ser ouvido. Peça, com gentileza, que escreva a mensagem.]');
      }
    } else if (message.type === 'image' || message.type === 'document') {
      receivedFiles = true;
      // Checked against the company's document lists; only the result is kept.
      const token = await mediaAccessToken(connection.accessTokenEncrypted);
      const checked = token
        ? await readWhatsAppDocument({
          tenantId: input.tenantId,
          agentId: runtime.id,
          conversationId: conversation.id,
          connectionId: connection.id,
          accessToken: token,
          message,
        }).catch(() => null)
        : null;
      extraUserNotes.push(documentNote(checked, MEDIA_NOTES[message.type]));
    } else if (MEDIA_NOTES[message.type]) {
      extraUserNotes.push(MEDIA_NOTES[message.type]);
    } else if (providerTypeOf(message.metadata) === 'unsupported') {
      extraUserNotes.push(UNSUPPORTED_NOTE);
    }
  }
  if (cpfEnabled) extraUserNotes.push('[Nota interna: nunca repita o CPF do cliente nem o inclua em resumos ou tarefas.]');
  if (receivedFiles) extraUserNotes.push(receivedFilesNote(runtime.attendantRole));
  // Retry on subsequent turns as well; task creation and audit are atomic and permanent.
  await ensureSignedClosingTask({tenantId:input.tenantId,conversationId:conversation.id}).catch(()=>undefined);
  // The last document arrived and the company sends contracts by ZapSign: the link follows the reply.
  const contractDue = receivedFiles
    ? await contractReadiness(input.tenantId, conversation.id).catch(() => null)
    : null;
  if (contractDue) extraUserNotes.push(CONTRACT_COMING_NOTE);
  const turnTextRaw = (parts.join('\n') || extraUserNotes.join('\n') || (takeover ? latestInbound.text?.trim() : '') || 'Olá');
  const turnText = (cpfEnabled ? redactCpfText(turnTextRaw) : turnTextRaw).slice(0, 2_000);
  if (takeover) extraUserNotes.push(CLOSER_TAKEOVER_NOTE);
  if (input.trigger === 'handback') {
    extraUserNotes.push('[Nota interna, não mostre ao cliente: a equipe devolveu esta conversa para você. Responda o que o cliente perguntou ou pediu nas últimas mensagens e continue o atendimento de onde parou, sem repetir o que a equipe já disse.]');
  }

  // A Flip AI conversation state binds the conversation to the agent answering it.
  const state = await prisma.flipAiConversationState.upsert({
    where: { conversationId: conversation.id },
    create: { tenantId: input.tenantId, agentId: runtime.id, conversationId: conversation.id, status: 'active' },
    update: {},
  });
  if (state.tenantId !== input.tenantId) return { replied: false, reason: 'state_conflict' };
  if (state.agentId !== runtime.id) {
    await prisma.flipAiConversationState.update({ where: { conversationId: conversation.id }, data: { agentId: runtime.id } });
  }

  const plan = await assertFlipAiConversationRuntimeReady({ tenantId: input.tenantId });
  // One takeover per customer message, apart from the usual answer to that message.
  const requestKey = `whatsapp:${input.tenantId}:${conversation.id}:${takeover ? 'closer:' : ''}${latestInbound.id}`;
  const attemptToken = randomUUID();
  let event;
  try {
    event = await prisma.flipAiUsageEvent.create({
      data: {
        tenantId: input.tenantId,
        agentId: runtime.id,
        conversationId: conversation.id,
        requestKey,
        operation: 'chat_response',
        provider: plan.provider,
        model: plan.model,
        status: 'processing',
        units: 1,
        metadata: {
          conversationId: conversation.id,
          messageId: latestInbound.id,
          inputHash: digest(turnText),
          knowledgeIndexId: runtime.knowledgeIndexId,
          attemptToken,
          attemptStartedAt: now.toISOString(),
          phase: 'retrieval',
          runtimeVersion: plan.runtimeVersion,
          runtimeProvider: plan.provider,
          runtimeTask: plan.task,
          runtimeModality: plan.modality,
          modelRouting: plan.modelRouting,
          inputMode,
          humanConversationPolicyVersion: FLIP_AI_HUMAN_CONVERSATION_POLICY_VERSION,
          channel: 'whatsapp',
          whatsappConnectionId: connection.id,
          trigger: input.trigger,
        } as Prisma.InputJsonValue,
      },
    });
  } catch (error) {
    // Another run already answers this message (the same notice can arrive twice).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { replied: false, reason: 'duplicate_run' };
    throw error;
  }

  const turn: ExecuteTurn = {
    mode: 'execute',
    tenantId: input.tenantId,
    agentId: runtime.id,
    conversationId: conversation.id,
    requestKey,
    eventId: event.id,
    messageId: latestInbound.id,
    text: turnText,
    inputMode,
    attemptToken,
    knowledgeIndexId: runtime.knowledgeIndexId,
    outboundExternalId: `ai:whatsapp:${event.id}`,
    attribution: undefined,
  };

  // Older voice notes of the conversation (the customer's and the team's) are transcribed once and
  // kept, so the AI reads what was said in audio, not only what was typed.
  await transcribeRecentVoiceNotes({
    tenantId: input.tenantId,
    conversationId: conversation.id,
    agentId: runtime.id,
    connectionId: connection.id,
    accessTokenEncrypted: connection.accessTokenEncrypted,
    knownNames,
  }).catch(() => undefined);

  try {
    let context = await buildPublicChatContext(runtime, turn);
    const gojusNote = await requestGoJusAgentQuery({tenantId:input.tenantId,conversationId:conversation.id,messageId:latestInbound.id,agentId:runtime.id,channel:'whatsapp'});
    const recentOutbound = await prisma.message.findMany({
      where: { tenantId: input.tenantId, conversationId: conversation.id, direction: 'outbound', sentByUserId: null },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { metadata: true, text: true },
    });
    const aiRepliesSoFar = recentOutbound.filter((message) => typeof metadataOf(message.metadata).aiAgentId === 'string').length;
    const whatsappName = whatsappContactName(conversation.externalContactIdentity.displayName);
    // A lead that registered before (a form, the team): its name is the one to confirm, not the WhatsApp profile.
    const registration = conversation.leadId
      ? await leadRegistration(input.tenantId, conversation.leadId).catch(() => null)
      : null;
    const registrationName = registration
      ? registrationNameState({
        registeredName: registration.name,
        preferredName: registration.preferredName,
        aiRepliesSoFar,
      })
      : null;
    const profileName = registrationName?.nameToConfirm || whatsappName;
    const nameConfirmed = registrationName
      ? Boolean(registrationName.knownName)
      : conversation.leadId
        ? await isLeadNameConfirmed(input.tenantId, conversation.leadId, profileName)
        : false;
    // When the AI's last question was the name, the answer is read here too, not only by the model.
    const nameInAnswer = alignNameSpelling(
      // A plain "sim" only confirms a name the AI actually offered ("Posso te chamar de X?").
      nameFromReply(recentOutbound[0]?.text, turnText, clearFirstName(profileName)),
      knownNames,
    );
    const documents = await conversationDocumentContext(input.tenantId, conversation.id).catch(() => null);
    // Documents that finish the attendance (procuração, contrato): when the company's text says, the AI sends them.
    const closing = await closingDocumentsContext(input.tenantId, conversation.id).catch(() => null);
    // The moment the conversation engine (JEV) read in the last answer: guides the length.
    const lastJourneyStage = await prisma.flipAiUsageEvent.findFirst({
      where: { tenantId: input.tenantId, conversationId: conversation.id, operation: 'chat_response', status: 'confirmed' },
      orderBy: { createdAt: 'desc' },
      select: { metadata: true },
    }).then((row) => {
      const meta = row?.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata) ? row.metadata as Record<string, unknown> : {};
      const decision = meta.decisionSnapshot && typeof meta.decisionSnapshot === 'object' ? meta.decisionSnapshot as Record<string, unknown> : {};
      return typeof decision.journeyStage === 'string' ? decision.journeyStage : null;
    }).catch(() => null);
    // Someone of the team (in FlipForm or on the phone) already talked to this customer.
    const teamInvolved = await prisma.message.count({
      where: {
        tenantId: input.tenantId, conversationId: conversation.id, direction: 'outbound',
        OR: [{ sentByUserId: { not: null } }, { metadata: { path: ['businessAppEcho'], equals: true } }],
      },
    }).then((count) => count > 0).catch(() => false);
    context = {
      ...context,
      instructions: `${context.instructions}\n\n${whatsappInstructions({
        agentName: runtime.name,
        companyName: conversation.tenant.name,
        introduction: whatsappIntroduction(settings.introduction, conversation.tenant.name),
        firstReply: aiRepliesSoFar === 0,
        knownName: registrationName
          ? nameInAnswer || registrationName.knownName
          : nameConfirmed ? whatsappContactName(conversation.lead?.name) : nameInAnswer,
        profileName,
        nameAsked: askedForName(recentOutbound.map((message) => message.text)),
        nameClarificationNeeded: shouldClarifyName(recentOutbound[0]?.text, turnText),
        role: runtime.attendantRole,
        registrationNote: registration?.fromForm && recentOutbound.length === 0
          ? registrationNote({ companyName: conversation.tenant.name, registeredAt: registration.createdAt, now })
          : null,
        teamInvolved,
      })}\n${replyLengthRule({ customerText: turnText, journeyStage: lastJourneyStage })}${documents ? `\n\n${documents.text}` : ''}${closing ? `\n\n${closing.instruction}` : ''}${gojusNote ? `\n\n${gojusNote}` : ''}`,
      messages: cpfEnabled ? redactCpfPayload(extraUserNotes.length
        ? [...context.messages, { role: 'user' as const, content: extraUserNotes.join('\n') }]
        : context.messages) : extraUserNotes.length
        ? [...context.messages, { role: 'user' as const, content: extraUserNotes.join('\n') }]
        : context.messages,
    };

    // The customer asked for a video call: a person of the team calls. The AI says nothing, only
    // creates the urgent task for the lead's attendant and leaves the conversation to her.
    if (customerAsksVideoCall(turnText)) {
      await handOffForVideoCall({ tenantId: input.tenantId, conversationId: conversation.id, agentId: runtime.id });
      await failPublicChatTurn(turn, { kind: 'definitive', code: 'WHATSAPP_AI_VIDEO_CALL_HANDOFF' }, 'response');
      return { replied: false, reason: 'video_call_handoff' };
    }

    const raw = await executeFlipAiConversationResponse({
      tenantId: input.tenantId,
      conversationId: conversation.id,
      agentId: runtime.id,
      context,
      textFormat: PUBLIC_CHAT_DECISION_FORMAT,
      timeoutMs: 40_000,
    });
    const decision = parsePublicChatDecision(raw.text);
    const parsed = cpfEnabled ? redactCpfPayload(decision) : decision;
    // A task for the team never reaches the customer: it is taken out of the reply here.
    const teamTask = extractTeamTask(parsed.reply);
    parsed.reply = teamTask.reply;
    // The customer accepted the video call: same as asking for it, nothing is sent.
    if (extractVideoCall(parsed.reply).requested) {
      await handOffForVideoCall({ tenantId: input.tenantId, conversationId: conversation.id, agentId: runtime.id });
      await failPublicChatTurn(turn, { kind: 'definitive', code: 'WHATSAPP_AI_VIDEO_CALL_HANDOFF' }, 'response');
      return { replied: false, reason: 'video_call_handoff' };
    }
    const closingSend = extractSendDocuments(parsed.reply);
    parsed.reply = closingSend.reply;
    parsed.qualification = applyBrainFinalQualification(parsed.qualification, context.brainAssessment);
    parsed.reply = enforceContactMoment(parsed.reply, context.contactMoment);
    // Without the marks of a machine text (dashes, semicolons), whatever the model wrote.
    const styledReply = cleanChatStyle(withWhatsAppSourceLinks(toWhatsAppText(parsed.reply), context.sources));
    const reply = cpfEnabled ? redactCpfText(styledReply) : styledReply;
    if (!reply) throw new OpenAiResponseError('definitive', 'WHATSAPP_AI_EMPTY_REPLY');

    // A person may have answered while the AI was thinking: then the AI stays quiet. Compared by the
    // moment each message was stored, and never counting the last answer that was already there.
    const answeredMeanwhile = await prisma.message.findFirst({
      where: {
        tenantId: input.tenantId, conversationId: conversation.id, direction: 'outbound',
        createdAt: { gt: latestOutbound?.createdAt || new Date(0) },
        ...(latestOutbound ? { id: { not: latestOutbound.id } } : {}),
      },
      select: { id: true },
    });
    const pausedMeanwhile = await prisma.conversation.findFirst({ where: { id: conversation.id }, select: { aiPausedAt: true, aiPauseReason: true } });
    if (answeredMeanwhile || (pausedMeanwhile && isConversationAiPaused(pausedMeanwhile, settings.resumeAfterHours, new Date()))) {
      await failPublicChatTurn(turn, { kind: 'definitive', code: 'WHATSAPP_AI_TEAM_ANSWERED' }, 'response');
      return { replied: false, reason: 'team_answered_meanwhile' };
    }

    // Voice note instead of text when the company turned it on (first only for the test numbers).
    const voice = await whatsappVoiceSettings(input.tenantId).catch(() => null);
    const voiceWanted = voice && voice.mode !== 'off' && shouldSendVoice({
      mode: voice.mode,
      testNumber: isTestPhoneNumber(settings.testPhoneNumbers, conversation.externalContactIdentity.externalUserId),
      prefersAudio: prefersAudioReplies(context.memorySnapshot?.facts, parsed.memoryPatch?.facts),
      reply,
    });
    const voiceSent = voiceWanted && voice
      ? await sendWhatsAppVoiceReply({
        tenantId: input.tenantId, conversationId: conversation.id, idempotencyKey: `flipai-voice-${event.id}`,
        agent: { id: runtime.id, name: runtime.name }, settings: voice, reply,
      })
      : null;
    // A long reply goes as two messages, as a person types (the first keeps the usual key).
    const bubbles = voiceSent ? [reply] : splitIntoBubbles(reply);
    const sent = voiceSent || await enqueueAndDispatchWhatsAppTextMessage({
      tenantId: input.tenantId,
      conversationId: conversation.id,
      requestedByUserId: '',
      text: bubbles[0]!,
      idempotencyKey: `flipai-${event.id}`,
      aiSender: { agentId: runtime.id, agentName: runtime.name },
    });
    if (sent.status === 'failed') {
      await failPublicChatTurn(turn, { kind: 'definitive', code: 'WHATSAPP_AI_SEND_FAILED' }, 'response');
      return { replied: false, reason: 'send_failed' };
    }
    if (bubbles[1]) {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await enqueueAndDispatchWhatsAppTextMessage({
        tenantId: input.tenantId,
        conversationId: conversation.id,
        requestedByUserId: '',
        text: bubbles[1],
        idempotencyKey: `flipai-${event.id}-2`,
        aiSender: { agentId: runtime.id, agentName: runtime.name },
      }).catch((error) => console.error('WhatsApp AI second message failed', { errorType: error instanceof Error ? error.name : 'unknown' }));
    }

    await completePublicChatTurn(
      turn,
      { ...raw, text: reply },
      parsed,
      context.evidenceMessageIds,
      context.sources,
      context.memorySnapshot,
      context.availabilitySnapshot,
      context.actionEligibility,
      context.actionPermission,
      { recordOutbound: false },
    );
    // A qualified conversation becomes a lead and Meta and Google Ads are told once (pilot only).
    await handleWhatsAppAiQualification({
      tenantId: input.tenantId,
      conversationId: conversation.id,
      runtime,
      classification: parsed.qualification?.classification,
      // The model may read "Simmm" as a name: only something that can be a name is kept.
      preferredName: alignNameSpelling(nameInAnswer || explicitNameFromMessage(turnText), knownNames),
      whatsappBusinessAccountId: connection.wabaId,
      qualification: parsed.qualification,
      model: raw.model,
      evidenceMessageIds: context.evidenceMessageIds,
    }).catch((error) => console.error('WhatsApp AI lead failed', { errorType: error instanceof Error ? error.name : 'unknown' }));
    // With a lead, the conversation may show it is time for the next stage of the funnel.
    await suggestStageFromConversation({
      tenantId: input.tenantId,
      conversationId: conversation.id,
      agentId: runtime.id,
      mode: settings.stageMode,
    }).catch((error) => console.error('WhatsApp AI stage suggestion failed', { errorType: error instanceof Error ? error.name : 'unknown' }));
    if (teamTask.task) {
      await createWhatsAppTeamTask({ tenantId: input.tenantId, conversationId: conversation.id, what: cpfEnabled ? redactCpfText(teamTask.task) : teamTask.task, urgent: teamTask.urgent })
        .catch((error) => console.error('WhatsApp AI team task failed', { errorType: error instanceof Error ? error.name : 'unknown' }));
    }
    if (closing && closingSend.send) {
      await sendClosingDocuments({
        tenantId: input.tenantId, conversationId: conversation.id, agent: { id: runtime.id, name: runtime.name },
        situation: closingSend.send, requestKey: event.id,
      }).catch((error) => console.error('Closing documents sending failed', { errorType: error instanceof Error ? error.name : 'unknown' }));
    }
    if (contractDue) {
      await sendContractIfReady({ tenantId: input.tenantId, conversationId: conversation.id, agent: { id: runtime.id, name: runtime.name } })
        .catch((error) => console.error('Contract sending failed', { errorType: error instanceof Error ? error.name : 'unknown' }));
    }
    return { replied: true, reason: 'sent' };
  } catch (error) {
    const failure = error instanceof OpenAiResponseError || error instanceof FlipAiConversationRuntimeError
      ? error : new OpenAiResponseError('ambiguous', 'WHATSAPP_AI_RESULT_AMBIGUOUS');
    await failPublicChatTurn(turn, failure, 'response').catch(() => undefined);
    console.error('WhatsApp AI reply failed', { tenantId: input.tenantId, conversationId: conversation.id, code: failure.code });
    return { replied: false, reason: 'failed' };
  }
}

async function transcribeWhatsAppVoiceNote(input: {
  tenantId: string;
  agentId: string;
  connectionId: string;
  accessTokenEncrypted: string | null;
  message: { id: string; metadata: Prisma.JsonValue | null };
  hint?: string;
  knownNames?: string[];
}) {
  // Already transcribed: read it again, never paid twice.
  const kept = messageTranscript(input.message.metadata);
  if (kept) return kept;
  const mediaId = metadataOf(input.message.metadata).mediaId;
  if (typeof mediaId !== 'string') return null;
  if (!await hasCreditsForAudio(input.tenantId)) return null;
  const accessToken = await mediaAccessToken(input.accessTokenEncrypted);
  if (!accessToken) return null;
  try {
    const media = await downloadWhatsAppMedia({ mediaId, accessToken });
    if (media.bytes.byteLength > MAX_VOICE_NOTE_BYTES) return null;
    const heard = await transcribeVoiceNote({ bytes: media.bytes, mimeType: media.mimeType, prompt: input.hint });
    if (!heard?.text) return null;
    await chargeAudioUsage({
      tenantId: input.tenantId,
      agentId: input.agentId,
      requestKey: `whatsapp-voice:${input.message.id}`,
      operation: FLIP_AI_VOICE_TRANSCRIPTION_OPERATION,
      model: heard.model,
      usage: resolveTranscriptionUsage({ reported: heard.reported, transcriptCharacters: heard.text.length }),
      metadata: { whatsappConnectionId: input.connectionId },
    });
    const text = alignTranscriptNames(heard.text.slice(0, 2_000), input.knownNames || []);
    await keepTranscript(input.tenantId, input.message.id, text);
    return text;
  } catch {
    return null;
  }
}

/** The transcript stays with the message: the Inbox shows it and the AI and the review read it. */
async function keepTranscript(tenantId: string, messageId: string, transcript: string) {
  await prisma.$executeRaw(Prisma.sql`
    UPDATE messages
    SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('transcript', ${transcript}::text)
    WHERE id = ${messageId} AND tenant_id = ${tenantId}
  `).catch(() => undefined);
}

/** At most this many older voice notes are transcribed per answer, so an answer never waits long. */
const OLDER_VOICE_NOTES_PER_ANSWER = 4;

async function transcribeRecentVoiceNotes(input: {
  tenantId: string;
  conversationId: string;
  agentId: string;
  connectionId: string;
  accessTokenEncrypted: string | null;
  knownNames: string[];
}) {
  const recent = await prisma.message.findMany({
    where: { tenantId: input.tenantId, conversationId: input.conversationId },
    orderBy: [{ createdAt: 'desc' }],
    take: 20,
    select: { id: true, type: true, metadata: true },
  });
  const missing = recent
    .filter((message) => message.type === 'audio' && !messageTranscript(message.metadata)
      && typeof metadataOf(message.metadata).mediaId === 'string')
    .slice(0, OLDER_VOICE_NOTES_PER_ANSWER);
  for (const message of missing) {
    await transcribeWhatsAppVoiceNote({
      tenantId: input.tenantId,
      agentId: input.agentId,
      connectionId: input.connectionId,
      accessTokenEncrypted: input.accessTokenEncrypted,
      message,
      hint: transcriptionHint(input.knownNames),
      knownNames: input.knownNames,
    });
  }
}

/**
 * "Devolver para a IA" / "Responder agora com a IA": when the customer's last message is still
 * unanswered, the AI answers it right away instead of waiting for a new message. Outside the 24-hour
 * window WhatsApp only accepts approved templates, so nothing is sent then.
 */
export async function pendingWhatsAppReply(input: { tenantId: string; conversationId: string; now?: Date }) {
  const now = input.now || new Date();
  const [latestInbound, latestOutbound] = await Promise.all([
    prisma.message.findFirst({
      where: { tenantId: input.tenantId, conversationId: input.conversationId, direction: 'inbound' },
      orderBy: [{ providerTimestamp: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      select: { id: true, providerTimestamp: true, createdAt: true },
    }),
    prisma.message.findFirst({
      where: { tenantId: input.tenantId, conversationId: input.conversationId, direction: 'outbound' },
      orderBy: [{ providerTimestamp: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      select: { providerTimestamp: true, createdAt: true },
    }),
  ]);
  if (!latestInbound) return { status: 'nothing_pending' as const };
  const inboundAt = latestInbound.providerTimestamp || latestInbound.createdAt;
  const outboundAt = latestOutbound ? latestOutbound.providerTimestamp || latestOutbound.createdAt : null;
  if (outboundAt && outboundAt >= inboundAt) return { status: 'nothing_pending' as const };
  if (now.getTime() - inboundAt.getTime() > 23 * 3_600_000) return { status: 'window_closed' as const };
  return {
    status: 'answering' as const,
    run: () => replyToWhatsAppConversation({
      tenantId: input.tenantId, conversationId: input.conversationId, inboundMessageId: latestInbound.id, trigger: 'handback',
    }),
  };
}

/** Waits for the customer to finish typing, then answers if this is still the latest message. */
export async function replyAfterQuietPeriod(input: { tenantId: string; conversationId: string; inboundMessageId: string }) {
  await new Promise((resolve) => setTimeout(resolve, WHATSAPP_AI_QUIET_SECONDS * 1_000));
  return replyToWhatsAppConversation({ ...input, trigger: 'message' });
}

/**
 * "Quando ninguém responder": conversations the team left without reply for the minutes chosen on
 * the number. Called by the scheduler; each conversation goes through the same checks as above.
 */
export async function sweepUnansweredWhatsAppConversations(now = new Date()) {
  const numbers = await prisma.tenantWhatsAppAiSettings.findMany({
    where: { enabled: true, scheduleMode: 'no_reply', connection: { status: 'connected' } },
    select: { tenantId: true, noReplyMinutes: true },
  });
  let replied = 0;
  for (const number of numbers) {
    const waitingSince = new Date(now.getTime() - number.noReplyMinutes * 60_000);
    const candidates = await prisma.conversation.findMany({
      where: {
        tenantId: number.tenantId,
        provider: 'meta',
        channel: 'whatsapp',
        lastInboundAt: { lte: waitingSince, gte: new Date(now.getTime() - 23 * 3_600_000) },
      },
      orderBy: { lastInboundAt: 'asc' },
      take: 50,
      select: { id: true, lastInboundAt: true, lastOutboundAt: true },
    });
    // Waiting: the customer wrote last and nobody answered after.
    const waiting = candidates
      .filter((candidate) => !candidate.lastOutboundAt || (candidate.lastInboundAt && candidate.lastOutboundAt < candidate.lastInboundAt))
      .slice(0, 10);
    for (const candidate of waiting) {
      const latest = await prisma.message.findFirst({
        where: { tenantId: number.tenantId, conversationId: candidate.id, direction: 'inbound' },
        orderBy: [{ providerTimestamp: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
        select: { id: true },
      });
      if (!latest) continue;
      const outcome = await replyToWhatsAppConversation({
        tenantId: number.tenantId, conversationId: candidate.id, inboundMessageId: latest.id, trigger: 'no_reply_sweep', now,
      }).catch(() => ({ replied: false, reason: 'failed' }));
      if (outcome.replied) replied += 1;
    }
  }
  return { numbers: numbers.length, replied };
}
