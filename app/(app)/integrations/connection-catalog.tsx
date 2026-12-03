'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ChevronRight, Code2 } from 'lucide-react';
import { CatalogAppIcon } from './catalog-app-icon';
import { WHATSAPP_CONNECTION_CHANGED_EVENT, CATALOG_CONNECTION_CHANGED_EVENT } from './connection-events';
import { WHATSAPP_NUMBERS_CHANGED } from './whatsapp-numbers-card';
import { visibleApps, type PresentedApp } from '@/lib/integration-catalog/presentation';
type Props = { apps: PresentedApp[]; catalogAvailable:boolean; planSlug:string|null; universal: boolean; sandbox: boolean; api: boolean; inboxOnly?: boolean; gojus: boolean; gojusQa?: boolean;
  status: { whatsapp: number | null; instagram: number | null; meta: number | null } };
function savedStatus(count: number | null) {
  return count === null ? 'Status indisponível' : count === 0 ? 'Nenhum vínculo ativo registrado' : count + ' vínculo(s) ativo(s) registrado(s)';
}
export function ConnectionCatalog({ apps, catalogAvailable, planSlug, universal, sandbox, api, inboxOnly = false, gojus, gojusQa = false, status }: Props) {
  const router = useRouter();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), 150);
    };
    const events = [WHATSAPP_CONNECTION_CHANGED_EVENT, WHATSAPP_NUMBERS_CHANGED, CATALOG_CONNECTION_CHANGED_EVENT];
    events.forEach(event => window.addEventListener(event, refresh));
    return () => {
      clearTimeout(timer);
      events.forEach(event => window.removeEventListener(event, refresh));
    };
  }, [router]);
  const entries = visibleApps(apps,planSlug,universal,inboxOnly,gojusQa);
  useEffect(() => {
    const legacy: Record<string,string> = {'#whatsapp-connection':'whatsapp','#whatsapp-templates':'whatsapp','#instagram-connection':'instagram','#meta-google-settings':'meta-ads','#google-funnel':'google-ads','#gojus-connection':'gojus','#universal-sandbox':'asaas','#flipform-api':'flipform-api'};
    const target=legacy[window.location.hash];
    if (target && (target==='flipform-api' ? api : visibleApps(apps,planSlug,universal,inboxOnly,gojusQa).some(app=>app.id===target))) router.replace('/integrations?app='+encodeURIComponent(target));
  },[router,apps,planSlug,universal,inboxOnly,api,gojusQa]);
  const groups = [...new Set(entries.map(app=>app.category))];
  return <section className="space-y-4" aria-label="Catálogo de aplicativos">
    <p className="text-sm text-muted-foreground">Selecione um aplicativo para abrir suas configurações. Vínculos registrados não comprovam disponibilidade atual da API do fornecedor.</p>
    {!catalogAvailable && <p role="status" className="text-sm text-muted-foreground">Catálogo personalizado indisponível; exibindo a configuração padrão.</p>}
    {groups.map(category=><div key={category} className="space-y-3"><h2 className="font-semibold">{category}</h2><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {entries.filter(app=>app.category===category).map(app => {
        const configurable = Boolean(app.anchor) || (app.id==='asaas' && sandbox) || (app.id==='gojus' && gojus);
        const info = app.id === 'whatsapp' ? savedStatus(status.whatsapp) : app.id === 'instagram' ? savedStatus(status.instagram) :
          app.id === 'meta-ads' ? savedStatus(status.meta) : app.id === 'google-ads' ? 'Configuração de conversões disponível' :
          app.id === 'gojus' && gojus ? 'Contas individuais; login automático sujeito à homologação' :
          app.id === 'cessao-credit' ? 'Configuração técnica; sincronização bloqueada' :
          app.id === 'asaas' && sandbox ? 'Somente ambiente de testes' : 'Conector ainda não homologado';
        return <Link key={app.id} href={'/integrations?app='+encodeURIComponent(app.id)} className="rounded-xl border bg-card p-4 flex flex-col gap-3 transition-colors hover:border-primary hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <div className="flex items-center gap-3"><CatalogAppIcon app={app}/><div><h3 className="font-semibold text-sm">{app.label}</h3><p className="text-xs text-muted-foreground">{app.description}</p></div></div>
          <p className="text-xs text-muted-foreground mt-auto">{info}</p>
          <div className="flex items-center justify-between text-sm font-medium">{configurable?'Configurar':'Em preparação'}<ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true"/></div>
        </Link>;
      })}
    </div></div>)}
    {api && <div className="space-y-3"><h2 className="font-semibold">Aplicativos internos e API</h2><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"><Link href="/integrations?app=flipform-api" className="rounded-xl border bg-card p-4 flex flex-col gap-3 transition-colors hover:border-primary hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><div className="flex items-center gap-3"><span aria-hidden="true" className="w-12 h-12 rounded-xl bg-blue-100 text-blue-800 flex items-center justify-center shrink-0"><Code2 className="h-7 w-7"/></span><div><h3 className="font-semibold text-sm">API do FlipForm</h3><p className="text-xs text-muted-foreground">Tokens, escopos e sistemas que consultam o FlipForm</p></div></div><div className="flex items-center justify-between text-sm font-medium">Gerenciar API<ChevronRight className="h-4 w-4" aria-hidden="true"/></div></Link></div></div>}
  </section>;
}
