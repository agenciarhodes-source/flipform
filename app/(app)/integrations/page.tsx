import { redirect } from 'next/navigation';
import { UniversalSandboxCard } from './universal-sandbox-card';
import { sandboxAvailable } from '@/lib/universal-connectors/sandbox-policy';
import { getVerifiedSession } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { ClientConnectionOnboarding } from './client-connection-onboarding';
import { GoogleFunnelCard } from './google-funnel-card';
import { IntegrationsClient } from './integrations-client';
import { readCatalogConnectionCounts } from '@/lib/integration-catalog/connection-counts';
import { readGlobalCatalog } from '@/lib/integration-catalog/store';
import { ConnectionCatalog } from './connection-catalog';
import { NativeApiPanel } from './native-api-panel';
import { getWorkspace360Access } from '@/lib/workspace-360/access';
import { WhatsAppEmbeddedSignupCard } from './whatsapp-embedded-signup-card';
import { WhatsAppNumbersCard } from './whatsapp-numbers-card';
import { WhatsAppTemplatesCard } from './whatsapp-templates-card';
import { InstagramBusinessLoginCard } from './instagram-business-login-card';
import { CessaoIntegrationCard } from './cessao-integration-card';
import { cessaoConfigVisible, readCessaoConfig } from '@/lib/cessao-credit/config-vault';
import { GoJusIntegrationCard } from './gojus-integration-card';
import { personalAccountsAuthorized } from '@/lib/gojus/personal-account-vault';
import { personalAccountConfig } from '@/lib/gojus/personal-account-rules';
import { tenantPlanSlug } from '@/lib/session-access';
import { isInboxOnlyPlan } from '@/lib/billing/inbox-plan-rules';

import Link from 'next/link';
import { ArrowLeft, Code2 } from 'lucide-react';
import { visibleApps } from '@/lib/integration-catalog/presentation';
import { CatalogAppIcon } from './catalog-app-icon';
export const dynamic = 'force-dynamic';
type Search = Record<string, string | string[] | undefined>;
export default async function IntegrationsPage({searchParams}: {searchParams: Promise<Search>}) {
  const session = await getVerifiedSession();
  if (!session) redirect('/login');
  if (!can(session.role, 'INTEGRATIONS_VIEW')) redirect('/dashboard');
  const params = await searchParams;
  const [status,catalog,planSlug] = await Promise.all([readCatalogConnectionCounts(),readGlobalCatalog(),tenantPlanSlug(session.tenantId)]);
  const inboxOnly = session.globalRole !== 'platform_admin' && isInboxOnlyPlan(planSlug);
  const access = inboxOnly ? {universal:false,api:false} : await getWorkspace360Access(session);
  const sandbox = !inboxOnly && session.role === 'developer' && sandboxAvailable(session.tenantId);
  const gojus = !inboxOnly && session.role === 'developer' && await personalAccountsAuthorized(session);
  const gojusQa = gojus && planSlug === 'gojus-qa' && personalAccountConfig(process.env);
  const cessao = !inboxOnly && access.universal && await cessaoConfigVisible(session);
  const entries = visibleApps(catalog.apps,planSlug,access.universal,inboxOnly,gojusQa).filter(a=>a.id!=='cessao-credit'||cessao);
  if (params.app === undefined) {
    const provider = typeof params.meta === 'string' ? 'meta' : typeof params.instagram === 'string' ? 'instagram' : null;
    if (provider) {
      const query = new URLSearchParams({app:provider === 'meta' ? 'meta-ads' : 'instagram'});
      for (const key of [provider,'stage','code']) {
        const value = params[key];
        if (typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value)) query.set(key,value);
      }
      redirect('/integrations?' + query.toString());
    }
  }
  const selected = typeof params.app === 'string' ? params.app : null;
  const app = entries.find(item=>item.id===selected);
  const nativeApi = selected === 'flipform-api' && access.api && session.role === 'developer';
  if (params.app !== undefined && !app && !nativeApi) redirect('/integrations');
  if (!selected) return <section className="p-6 max-w-7xl space-y-4">
    <h1 className="text-3xl font-bold">Integrações e API</h1>
    <p className="text-sm text-muted-foreground">Central de aplicativos, conexões e credenciais da empresa. Catálogo visual compartilhado pela plataforma; cada autorização é individual por empresa.</p>
    <ConnectionCatalog apps={catalog.apps.filter(a=>a.id!=='cessao-credit'||cessao)} catalogAvailable={catalog.available} planSlug={planSlug} universal={access.universal} sandbox={sandbox} api={access.api} inboxOnly={inboxOnly} gojus={gojus} gojusQa={gojusQa} status={status} />
  </section>;
  const configured = nativeApi || ['whatsapp','instagram','google-ads','meta-ads'].includes(selected) || (selected==='gojus' && gojus) || (selected==='asaas' && sandbox) || (selected==='cessao-credit' && cessao);
  return <div className="max-w-7xl space-y-4 pb-6">
    <header className="px-6 pt-6 space-y-4">
      <Link href="/integrations" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden="true"/>Todos os aplicativos</Link>
      <div className="flex items-center gap-3">
        {app ? <CatalogAppIcon app={app}/> : <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-100 text-blue-800"><Code2 className="h-7 w-7"/></span>}
        <div><h1 className="text-2xl font-bold">{app?.label || 'API do FlipForm'}</h1><p className="text-sm text-muted-foreground">{app?.description || 'Tokens, escopos e acesso de sistemas externos'}</p></div>
      </div>
    </header>
    {selected==='whatsapp' && <>
      {!inboxOnly && <ClientConnectionOnboarding />}
      <div id="whatsapp-connection" className="scroll-mt-24 space-y-4"><WhatsAppEmbeddedSignupCard /><WhatsAppNumbersCard /></div>
      <div id="whatsapp-templates" className="scroll-mt-24"><WhatsAppTemplatesCard /></div>
      {!inboxOnly && <IntegrationsClient key="whatsapp" scope="whatsapp" />}
    </>}
    {selected==='instagram' && <div id="instagram-connection"><InstagramBusinessLoginCard /></div>}
    {selected==='meta-ads' && <IntegrationsClient key="meta" scope="meta" />}
    {selected==='google-ads' && <><IntegrationsClient key="google" scope="google" /><GoogleFunnelCard /></>}
    {selected==='gojus' && gojus && <GoJusIntegrationCard />}
    {selected==='cessao-credit' && cessao && <CessaoIntegrationCard initial={await readCessaoConfig(session)} />}
    {selected==='asaas' && sandbox && <UniversalSandboxCard />}
    {nativeApi && access.api && <div className="px-6"><NativeApiPanel session={session} /></div>}
    {!configured && <section className="mx-6 rounded-xl border bg-card p-5 space-y-2">
      <h2 className="font-semibold">Em preparação</h2>
      <p className="text-sm text-muted-foreground">{selected==='gojus' ? 'A configuração GoJus requer autorização específica da empresa e perfil Desenvolvedor. Acesso por navegador; nenhuma credencial deve ser informada sem autorização.' : 'Conector ainda não homologado. Esta página organiza o aplicativo; não permite autorizações, sincronização nem envio de dados.'}</p>
    </section>}
  </div>;
}
