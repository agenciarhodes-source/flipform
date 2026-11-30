import { NextResponse } from 'next/server';
import { withPermission } from '@/lib/rbac-server';
import { getClientIp, rateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { buildIntegrationSettingsData, integrationsSchema, serializeIntegrationSettings } from '@/lib/tracking';
import { prisma } from '@/lib/prisma';
import { logPlatformAudit } from '@/lib/platform-audit';
import { isSettingsScope, validScopedInput, scopedWriteData } from '@/lib/integration-settings-scope';

export const GET = withPermission('INTEGRATIONS_VIEW', async (_req, session) => {
  const settings = await prisma.tenantIntegrationSettings.findUnique({ where: { tenantId: session.tenantId } });
  await logPlatformAudit({ tenantId: session.tenantId, userId: session.userId, entityType: 'integration', entityId: session.tenantId, action: 'integrations.settings_viewed' });
  return NextResponse.json({ settings: serializeIntegrationSettings(settings) });
});

export const PUT = withPermission('INTEGRATIONS_EDIT', async (req, session) => {
  const rl = await rateLimit({ key: `integrations-put:${session.tenantId}:${getClientIp(req)}`, limit: 20, windowMs: 60_000 });
  if (!rl.allowed) return rateLimitResponse(rl);
  const body = await req.json();
  const parsed = integrationsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({
      error: parsed.error.issues[0]?.message || 'Dados inválidos para salvar integrações.',
      issues: parsed.error.flatten(),
    }, { status: 400 });
  }

  const existing = await prisma.tenantIntegrationSettings.findUnique({ where: { tenantId: session.tenantId } });
  let data: Record<string, unknown>;
  try {
    data = buildIntegrationSettingsData(parsed.data, existing);
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Não foi possível proteger os tokens.' }, { status: 400 });
  }

  const settings = await prisma.tenantIntegrationSettings.upsert({
    where: { tenantId: session.tenantId },
    create: { tenantId: session.tenantId, ...data } as any,
    update: data,
  });
  await logPlatformAudit({ tenantId: session.tenantId, userId: session.userId, entityType: 'integration', entityId: settings.id, action: 'integrations.settings_updated', metadata: { metaPixelEnabled: parsed.data.metaPixelEnabled, gtmEnabled: parsed.data.gtmEnabled, ga4Enabled: parsed.data.ga4Enabled, googleAdsEnabled: parsed.data.googleAdsEnabled } });
  return NextResponse.json({ ok: true, settings: serializeIntegrationSettings(settings) });
});

/** App-specific writes do not overwrite the other provider's configuration or omitted secrets. */
export const PATCH = withPermission('INTEGRATIONS_EDIT', async (req, session) => {
  const rl = await rateLimit({ key: `integrations-put:${session.tenantId}:${getClientIp(req)}`, limit: 20, windowMs: 60_000 });
  if (!rl.allowed) return rateLimitResponse(rl);
  const body=await req.json().catch(()=>null);
  if(!body||!isSettingsScope(body.scope)||!validScopedInput(body.scope,body.settings)) return NextResponse.json({error:'Configuração inválida.'},{status:400});
  const parsed=integrationsSchema.safeParse(body.settings);
  if(!parsed.success)return NextResponse.json({error:parsed.error.issues[0]?.message||'Configuração inválida.'},{status:400});
  const existing=await prisma.tenantIntegrationSettings.findUnique({where:{tenantId:session.tenantId}});
  let data:Record<string,unknown>;
  try{data=scopedWriteData(body.scope,body.settings,buildIntegrationSettingsData(parsed.data,existing));}
  catch{return NextResponse.json({error:'Não foi possível proteger os tokens.'},{status:400});}
  const settings=await prisma.tenantIntegrationSettings.upsert({where:{tenantId:session.tenantId},create:{tenantId:session.tenantId,...data} as any,update:data});
  await logPlatformAudit({tenantId:session.tenantId,userId:session.userId,entityType:'integration',entityId:settings.id,action:'integrations.settings_updated',metadata:{scope:body.scope}});
  return NextResponse.json({ok:true,settings:serializeIntegrationSettings(settings)});
});
