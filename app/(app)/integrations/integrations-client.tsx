'use client';
import { useEffect, useMemo, useState } from 'react';
import { buttonVariants } from '@/components/ui/button';
import { MetaDeliveryHealth } from '@/components/integrations/meta-delivery-health';
import { toast } from 'sonner';
import { normalizeIntegrationSettings } from '@/lib/integration-settings-client';
import { getFinalTrackingLogs } from '@/lib/tracking/logs';
import { MetaAssetSelector } from './meta-asset-selector';
import { notifyCatalogConnectionChanged } from './connection-events';
import { scopedSettingsPayload, type SettingsScope } from '@/lib/integration-settings-scope';

const providers = [
  { value: 'meta', label: 'Meta' },
  { value: 'google_ads', label: 'Google Ads' },
  { value: 'gtm', label: 'GTM' },
  { value: 'ga4', label: 'GA4' },
];
const eventNames = ['Lead', 'CompleteRegistration', 'Contact', 'QualifiedLead', 'InitiateCheckout', 'Purchase', 'CustomEvent'];
export function IntegrationsClient({scope}:{scope:SettingsScope|'whatsapp'}) {
  const allowedProviders = providers.filter(p=>scope==='meta'?p.value==='meta':scope==='google'?p.value!=='meta':false);
  const defaultProvider = scope==='google'?'google_ads':'meta';
  const [settings, setSettings] = useState<any>({ metaPixelEnabled: false, gtmEnabled: false, ga4Enabled: false, googleAdsEnabled: false });
  const [events, setEvents] = useState<any[]>([]);
  const [pipelines, setPipelines] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [connectingMeta, setConnectingMeta] = useState(false);
  const [disconnectingMeta, setDisconnectingMeta] = useState(false);
  const [metaConnection, setMetaConnection] = useState<any>({ platformAvailable: false, status: null, grantedScopes: [] });
  const [showMetaToken, setShowMetaToken] = useState(false);
  const [whatsappAgentSignature, setWhatsappAgentSignature] = useState<any>({ mode: 'disabled', schemaReady: true });
  const [savingWhatsappAgentSignature, setSavingWhatsappAgentSignature] = useState(false);
  const [attendants, setAttendants] = useState<any[]>([]);
  const [unassignedViewers, setUnassignedViewers] = useState<string[]>([]);
  const [savingUnassignedViewers, setSavingUnassignedViewers] = useState(false);
  const [form, setForm] = useState<any>({ provider: defaultProvider, eventName: 'Lead', enabled: true, currency: 'BRL' });

  function cleanSecretValue(value: string) {
    return value.trim().replace(/\s+/g, '');
  }

  async function pasteMetaToken() {
    try {
      const text = await navigator.clipboard.readText();
      const cleaned = cleanSecretValue(text);

      if (!cleaned) {
        toast.error('Nenhum texto encontrado na área de transferência.');
        return;
      }

      setSettings((prev: any) => ({ ...prev, metaAccessToken: cleaned }));
      setShowMetaToken(true);
      toast.success('Token colado no campo.');
    } catch {
      toast.error('Não foi possível acessar a área de transferência. Use Ctrl+V no campo.');
    }
  }

  async function load() {
    setLoading(true);
    setLoadError(false);
    async function read(url:string) {
      const response = await fetch(url,{cache:'no-store'});
      if (!response.ok) throw Error('Integração indisponível');
      return response.json();
    }
    try {
      if(scope==='whatsapp'){
        const w=await read('/api/inbox/whatsapp-settings');
        if(!w?.settings) throw Error('Configuração indisponível');
        setWhatsappAgentSignature(w.settings);
        setAttendants(Array.isArray(w.attendants)?w.attendants:[]);
        setUnassignedViewers(Array.isArray(w.settings.unassignedViewerUserIds)?w.settings.unassignedViewerUserIds:[]);
      }else{
        const [s,e,l,m]=await Promise.all([
          read('/api/integrations'),read('/api/integrations/events'),read('/api/integrations/event-logs'),
          scope==='meta'?read('/api/integrations/meta/connection'):Promise.resolve(null),
        ]);
        if(!Object.prototype.hasOwnProperty.call(s,'settings')) throw Error('Configuração indisponível');
        setSettings({...{metaPixelEnabled:false,gtmEnabled:false,ga4Enabled:false,googleAdsEnabled:false},...normalizeIntegrationSettings(s.settings)});
        setEvents((e.events||[]).filter((event:any)=>allowedProviders.some(p=>p.value===event.provider)));
        setPipelines(e.pipelines||[]);
        setLogs((l.logs||[]).filter((log:any)=>allowedProviders.some(p=>p.value===log.provider)));
        if(m) setMetaConnection(m);
        const firstPipeline=e.pipelines?.[0];
        const firstStage=firstPipeline?.stages?.[0];
        setForm((prev:any)=>({...prev,pipelineId:prev.pipelineId||firstPipeline?.id||'',stageId:prev.stageId||firstStage?.id||''}));
      }
    }catch{
      setLoadError(true);
      toast.error('Não foi possível carregar integrações.');
    }finally{setLoading(false);}
  }
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if(scope!=='meta') return;
    const result = new URLSearchParams(window.location.search).get('meta');
    if (result === 'authorized') toast.success('Conta Meta autorizada com sucesso.');
    if (result === 'cancelled') toast.error('A autorização foi cancelada.');
    if (result === 'permissions') toast.error('Algumas permissões necessárias não foram autorizadas.');
    if (result === 'error') toast.error('Não foi possível concluir a autorização Meta.');
  }, []);

  async function connectMeta() {
    setConnectingMeta(true);
    try {
      const response = await fetch('/api/integrations/meta/connect', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Não foi possível iniciar a autorização Meta.');
      const url = new URL(data.authorizationUrl);
      if (url.protocol !== 'https:' || url.hostname !== 'www.facebook.com') throw new Error('Destino de autorização inválido.');
      window.location.assign(url.toString());
    } catch (error: any) {
      toast.error(error.message || 'Não foi possível iniciar a autorização Meta.');
      setConnectingMeta(false);
    }
  }

  async function disconnectMeta() {
    if (!confirm('Desconectar a conta Meta deste tenant? O histórico será preservado, mas o runtime universal deixará de usar esta autorização.')) return;
    setDisconnectingMeta(true);
    try {
      const response = await fetch('/api/integrations/meta/connection', { method: 'DELETE' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Não foi possível desconectar a conta Meta.');
      notifyCatalogConnectionChanged();
      toast.success('Conta Meta desconectada deste tenant.');
      await load();
    } catch (error: any) {
      toast.error(error.message || 'Não foi possível desconectar a conta Meta.');
    } finally {
      setDisconnectingMeta(false);
    }
  }

  const selectedPipeline = useMemo(() => pipelines.find((p) => p.id === form.pipelineId), [pipelines, form.pipelineId]);
  const isMetaPurchase = form.provider === 'meta' && form.eventName === 'Purchase';
  const visibleLogs = useMemo(() => getFinalTrackingLogs(logs), [logs]);
  const metaIdentityLabel = metaConnection.metaUserName
    || (metaConnection.metaUserId ? `ID ${String(metaConnection.metaUserId).slice(-6)}` : null);

  async function saveSettings() {
    if(scope==='whatsapp'||loading||loadError)return;
    setSaving(true);
    try {
      const res = await fetch('/api/integrations', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({scope,settings:scopedSettingsPayload(scope,settings)}) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao salvar integrações.');
      setSettings(normalizeIntegrationSettings(data.settings));
      setShowMetaToken(false);
      toast.success('Integrações salvas com sucesso.');
    } catch (error: any) {
      toast.error(error.message || 'Erro ao salvar integrações.');
    } finally {
      setSaving(false);
    }
  }

  async function saveUnassignedViewers() {
    setSavingUnassignedViewers(true);
    try {
      const response = await fetch('/api/inbox/whatsapp-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unassignedViewerUserIds: unassignedViewers }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Não foi possível salvar quem vê as conversas sem responsável.');
      setUnassignedViewers(data.settings?.unassignedViewerUserIds || []);
      toast.success('Atendentes que veem conversas sem responsável atualizados.');
    } catch (error: any) {
      toast.error(error.message || 'Não foi possível salvar quem vê as conversas sem responsável.');
    } finally {
      setSavingUnassignedViewers(false);
    }
  }

  async function saveWhatsappAgentSignature() {
    setSavingWhatsappAgentSignature(true);
    try {
      const response = await fetch('/api/inbox/whatsapp-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: whatsappAgentSignature.mode }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Não foi possível salvar a identificação do atendente.');
      setWhatsappAgentSignature(data.settings);
      toast.success('Identificação do atendente no WhatsApp atualizada.');
    } catch (error: any) {
      toast.error(error.message || 'Não foi possível salvar a identificação do atendente.');
    } finally {
      setSavingWhatsappAgentSignature(false);
    }
  }

  async function testMeta() {
    setTesting(true);
    try {
      const res = await fetch('/api/integrations/test-event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'meta', eventName: 'Lead' }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.reason || data.error || 'Falha ao testar evento.');
      toast.success(data.reason || 'Evento de teste registrado.');
      await load();
    } catch (error: any) {
      toast.error(error.message || 'Falha ao testar evento.');
    } finally {
      setTesting(false);
    }
  }

  async function addEvent() {
    try {
      const payload = isMetaPurchase ? { ...form, conversionValue: null, currency: 'BRL' } : form;
      const res = await fetch('/api/integrations/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao criar evento.');
      toast.success('Evento do funil criado.');
      setForm({ provider: defaultProvider, eventName: 'Lead', enabled: true, currency: 'BRL', pipelineId: form.pipelineId, stageId: form.stageId });
      await load();
    } catch (error: any) {
      toast.error(error.message || 'Erro ao criar evento.');
    }
  }

  async function toggleEvent(event: any) {
    const res = await fetch(`/api/integrations/events/${event.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...event, enabled: !event.enabled }) });
    if (!res.ok) toast.error('Não foi possível atualizar o evento.');
    await load();
  }

  async function deleteEvent(id: string) {
    if (!confirm('Excluir este evento do funil?')) return;
    const res = await fetch(`/api/integrations/events/${id}`, { method: 'DELETE' });
    if (!res.ok) toast.error('Não foi possível excluir o evento.'); else toast.success('Evento excluído.');
    await load();
  }

  if(loading) return <div className="mx-6 rounded-lg border bg-card p-4 text-sm text-muted-foreground">Carregando integrações...</div>;
  if(loadError) return <div className="mx-6 rounded-lg border bg-card p-4 text-sm">Configuração indisponível. <button type="button" className={buttonVariants({variant:'outline',size:'sm',className:'ml-2'})} onClick={load}>Tentar novamente</button></div>;
  return <div className="px-6 space-y-6 max-w-7xl">
    {scope==='meta' && <div className="rounded-xl border bg-white p-5 space-y-4 shadow-sm">
        <div><h2 className="font-semibold text-lg">Meta</h2><p className="text-sm text-muted-foreground">Integração universal do FlipForm</p></div>
        <MetaDeliveryHealth />
        <div className="rounded-lg border bg-slate-50 p-4 space-y-3">
          <div className="flex items-center justify-between gap-3"><span className="text-sm font-medium">Estado da autorização</span><span className="rounded-full border bg-white px-2 py-1 text-xs">{{ authorized: 'Autorizado', expired: 'Expirado', error: 'Erro', revoked: 'Não conectado' }[metaConnection.status as string] || 'Não conectado'}</span></div>
          {metaConnection.status === 'authorized' && <>
            <div className="rounded-md border bg-white p-3">
              <p className="text-xs text-muted-foreground">{metaConnection.managedByPlatform ? 'Autorização Meta gerenciada pelo FlipForm' : 'Identidade Meta conectada neste tenant'}</p>
              <p className="text-sm font-medium">{metaIdentityLabel || (metaConnection.managedByPlatform ? 'Gerenciado pela plataforma' : 'Conta Meta autorizada')}</p>
            </div>
            <p className="text-xs text-muted-foreground">Os ativos vinculados a este tenant aparecem abaixo. A lista completa de contas acessíveis à identidade autorizadora nunca é disponibilizada neste painel.</p>
          </>}
          {metaConnection.managedByPlatform ? (
            <div className="rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">Esta integração é gerenciada pelo administrador do FlipForm. Conta de anúncios, Pixel/Dataset, reautorização e desconexão só podem ser alterados no Admin da plataforma.</div>
          ) : metaConnection.platformAvailable ? <div className="flex flex-wrap gap-2">
            <button type="button" className="px-4 py-2 rounded bg-blue-600 text-white text-sm disabled:opacity-60" onClick={connectMeta} disabled={connectingMeta || disconnectingMeta}>{connectingMeta ? 'Redirecionando...' : metaConnection.status === 'authorized' ? 'Trocar conta Meta' : 'Conectar com a Meta'}</button>
            {metaConnection.status === 'authorized' && <button type="button" className="px-4 py-2 rounded border text-sm disabled:opacity-60" onClick={disconnectMeta} disabled={connectingMeta || disconnectingMeta}>{disconnectingMeta ? 'Desconectando...' : 'Desconectar'}</button>}
          </div> : <p className="text-sm text-amber-700">A integração Meta ainda está sendo configurada pela plataforma.</p>}
          {metaConnection.status === 'authorized' && !metaConnection.managedByPlatform && <p className="text-xs text-muted-foreground">Reautorizar a mesma identidade preserva os ativos já vinculados. Ao trocar para outra identidade Meta, revise a conta de anúncios e o Pixel/Dataset antes de publicar novas campanhas.</p>}
        </div>
        <MetaAssetSelector connection={metaConnection} onSaved={load} />
        <div className="border-t pt-4"><h3 className="font-medium">Configuração manual — legado</h3><p className="text-xs text-muted-foreground">Estes dados continuam ativos para Pixel e Conversions API atuais.</p></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!settings.metaPixelEnabled} onChange={e=>setSettings({...settings, metaPixelEnabled:e.target.checked})} /> Ativar integração Meta</label>
        <input className="w-full border rounded p-2" placeholder="Meta Pixel ID" value={settings.metaPixelId||''} onChange={e=>setSettings({...settings, metaPixelId:e.target.value})} />
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="meta-access-token">Token da API de Conversões</label>
          <textarea
            id="meta-access-token"
            className="w-full min-h-[88px] resize-y border rounded p-2 font-mono text-sm"
            placeholder={settings.metaAccessTokenMasked || 'Cole aqui o Token da API de Conversões'}
            value={settings.metaAccessToken || ''}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            style={!showMetaToken && settings.metaAccessToken ? ({ WebkitTextSecurity: 'disc' } as any) : undefined}
            onChange={(e) => setSettings({ ...settings, metaAccessToken: e.target.value })}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text');
              const cleaned = cleanSecretValue(pasted);

              if (cleaned) {
                e.preventDefault();
                setSettings({ ...settings, metaAccessToken: cleaned });
                setShowMetaToken(true);
              }
            }}
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="px-3 py-2 rounded border text-sm disabled:opacity-60" onClick={pasteMetaToken}>Colar token</button>
            <button
              type="button"
              className="px-3 py-2 rounded border text-sm disabled:opacity-60"
              onClick={() => setShowMetaToken((prev) => !prev)}
              disabled={!settings.metaAccessToken}
            >
              {showMetaToken ? 'Ocultar token' : 'Mostrar token'}
            </button>
          </div>
          {settings.metaAccessToken ? (
            <p className="text-xs text-emerald-700">Novo token informado. Ele será criptografado ao salvar.</p>
          ) : settings.metaAccessTokenMasked ? (
            <p className="text-xs text-muted-foreground">Token já salvo: {settings.metaAccessTokenMasked}</p>
          ) : (
            <p className="text-xs text-muted-foreground">Cole o Token da API de Conversões gerado no Gerenciador de Eventos da Meta.</p>
          )}
        </div>
        <input className="w-full border rounded p-2" placeholder="Código de teste da Meta (opcional)" value={settings.metaTestEventCode||''} onChange={e=>setSettings({...settings, metaTestEventCode:e.target.value})} />
        <p className="text-xs text-muted-foreground">O token da API é armazenado com segurança e nunca será exibido novamente.</p>
        <div className="flex gap-2"><button className="px-4 py-2 rounded bg-black text-white disabled:opacity-60" onClick={saveSettings} disabled={saving}>{saving ? 'Salvando...' : 'Salvar'}</button><button className="px-4 py-2 rounded border disabled:opacity-60" onClick={testMeta} disabled={testing}>{testing ? 'Testando...' : 'Enviar evento de teste'}</button></div>
      </div>}
    {scope==='google' && <div className="rounded-xl border bg-white p-5 space-y-4 shadow-sm">
        <div><h2 className="font-semibold text-lg">Google</h2><p className="text-sm text-muted-foreground">Configure GTM, Google Ads e eventos de conversão para mensurar o desempenho das campanhas.</p></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!settings.gtmEnabled} onChange={e=>setSettings({...settings, gtmEnabled:e.target.checked})} /> Ativar GTM</label>
        <input className="w-full border rounded p-2" placeholder="GTM-XXXXXXX" value={settings.gtmContainerId||''} onChange={e=>setSettings({...settings, gtmContainerId:e.target.value})} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!settings.googleAdsEnabled} onChange={e=>setSettings({...settings, googleAdsEnabled:e.target.checked})} /> Ativar Google Ads</label>
        <input className="w-full border rounded p-2" placeholder="AW-123456789" value={settings.googleAdsId||''} onChange={e=>setSettings({...settings, googleAdsId:e.target.value})} />
        <input className="w-full border rounded p-2" placeholder="Conversion Label padrão" value={settings.googleAdsLabel||''} onChange={e=>setSettings({...settings, googleAdsLabel:e.target.value})} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!settings.ga4Enabled} onChange={e=>setSettings({...settings, ga4Enabled:e.target.checked})} /> Ativar GA4</label>
        <input className="w-full border rounded p-2" placeholder="G-XXXXXXXXXX" value={settings.ga4MeasurementId||''} onChange={e=>setSettings({...settings, ga4MeasurementId:e.target.value})} />
        <input className="w-full border rounded p-2" type="password" placeholder={settings.ga4ApiSecretMasked || 'GA4 API Secret'} value={settings.ga4ApiSecret||''} onChange={e=>setSettings({...settings, ga4ApiSecret:e.target.value})} />
        <button className="px-4 py-2 rounded bg-black text-white disabled:opacity-60" onClick={saveSettings} disabled={saving}>{saving ? 'Salvando...' : 'Salvar'}</button>
      </div>}
    {scope!=='whatsapp' && <div className="rounded-xl border bg-white p-5 space-y-4 shadow-sm">
      <div><h2 className="font-semibold text-lg">Eventos do funil</h2><p className="text-sm text-muted-foreground">Eventos de etapa representam avanço no funil. Para Meta Purchase, a etapa apenas habilita o gatilho: o valor real sempre vem de uma compra registrada no lead.</p></div>
      <div className="grid gap-2 md:grid-cols-4">
        <select className="border rounded p-2" value={form.pipelineId||''} onChange={e=>{ const p = pipelines.find(x=>x.id===e.target.value); setForm({...form, pipelineId:e.target.value, stageId:p?.stages?.[0]?.id || ''}); }}><option value="">Pipeline</option>{pipelines.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select className="border rounded p-2" value={form.stageId||''} onChange={e=>setForm({...form, stageId:e.target.value})}><option value="">Etapa</option>{(selectedPipeline?.stages||[]).map((s:any)=><option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <select className="border rounded p-2" value={form.provider} onChange={e=>setForm({...form, provider:e.target.value})}>{allowedProviders.map(p=><option key={p.value} value={p.value}>{p.label}</option>)}</select>
        <select className="border rounded p-2" value={form.eventName} onChange={e=>setForm({...form, eventName:e.target.value})}>{eventNames.map(e=><option key={e} value={e}>{e === 'CustomEvent' ? 'Evento personalizado' : e}</option>)}</select>
        {form.eventName === 'CustomEvent' && <input className="border rounded p-2" placeholder="Nome personalizado" value={form.customEventName||''} onChange={e=>setForm({...form, customEventName:e.target.value})} />}
        <input className="border rounded p-2" placeholder="Label Google / nome externo" value={form.conversionLabel||''} onChange={e=>setForm({...form, conversionLabel:e.target.value})} />
        <div className="space-y-1">
          <input className="w-full border rounded p-2 disabled:bg-muted disabled:text-muted-foreground" type="number" step="0.01" placeholder={isMetaPurchase ? 'Valor automático da compra' : 'Valor opcional'} aria-label={isMetaPurchase ? 'Valor automático da compra' : 'Valor opcional'} value={isMetaPurchase ? '' : form.conversionValue||''} disabled={isMetaPurchase} onChange={e=>setForm({...form, conversionValue:e.target.value})} />
          <p className="text-xs text-muted-foreground">{isMetaPurchase ? 'O valor e a moeda vêm automaticamente da compra registrada no lead. Nenhum valor fixo é necessário.' : 'Valor opcional'}</p>
        </div>
        <label className="flex items-center gap-2 text-sm border rounded p-2"><input type="checkbox" checked={!!form.enabled} onChange={e=>setForm({...form, enabled:e.target.checked})} /> Ativo</label>
      </div>
      <button className="px-4 py-2 rounded bg-black text-white" onClick={addEvent}>Adicionar evento</button>
      <div className="overflow-x-auto border rounded-lg"><table className="w-full text-sm"><thead className="bg-muted"><tr><th className="p-2 text-left">Pipeline</th><th className="p-2 text-left">Etapa</th><th className="p-2 text-left">Provedor</th><th className="p-2 text-left">Evento</th><th className="p-2 text-left">Label/Valor</th><th className="p-2 text-left">Status</th><th className="p-2 text-left">Ações</th></tr></thead><tbody>{events.map(ev=>{ const p=pipelines.find(x=>x.id===ev.pipelineId); const st=p?.stages?.find((s:any)=>s.id===ev.stageId); const purchaseValueFromLead=ev.provider==='meta'&&ev.eventName==='Purchase'; return <tr key={ev.id} className="border-t"><td className="p-2">{p?.name || ev.pipelineId}</td><td className="p-2">{st?.name || ev.stageId}</td><td className="p-2">{providers.find(p=>p.value===ev.provider)?.label || ev.provider}</td><td className="p-2">{ev.customEventName || ev.eventName}</td><td className="p-2">{ev.conversionLabel || '-'} {purchaseValueFromLead ? '· valor da compra registrada' : ev.conversionValue ? `· R$ ${ev.conversionValue}` : ''}</td><td className="p-2">{ev.enabled ? 'Ativo' : 'Inativo'}</td><td className="p-2 space-x-2 whitespace-nowrap"><button className={buttonVariants({ variant: 'outline', size: 'sm' })} onClick={()=>toggleEvent(ev)}>{ev.enabled ? 'Desativar' : 'Ativar'}</button><button className={buttonVariants({ variant: 'outline', size: 'sm', className: 'text-red-600 hover:text-red-700' })} onClick={()=>deleteEvent(ev.id)}>Excluir</button></td></tr>})}{events.length===0 && <tr><td className="p-4 text-muted-foreground" colSpan={7}>Nenhum evento configurado.</td></tr>}</tbody></table></div>
    </div>}
    {scope==='whatsapp' && <>
    <div className="rounded-xl border bg-white p-5 space-y-4 shadow-sm">
      <div>
        <h2 className="font-semibold text-lg">Identificação do atendente no WhatsApp</h2>
        <p className="text-sm text-muted-foreground">Define quando o cliente verá o nome de quem está atendendo. A autoria interna do Inbox continua sendo registrada em todos os modos.</p>
      </div>
      {!whatsappAgentSignature.schemaReady && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Esta configuração ainda aguarda a atualização segura do banco. Enquanto isso, nenhuma assinatura é adicionada às mensagens do cliente.
        </div>
      )}
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Mostrar nome do atendente ao cliente</span>
        <select
          className="w-full rounded border bg-white p-2 text-sm"
          value={whatsappAgentSignature.mode || 'disabled'}
          disabled={!whatsappAgentSignature.schemaReady || savingWhatsappAgentSignature}
          onChange={e=>setWhatsappAgentSignature((current:any)=>({ ...current, mode:e.target.value }))}
        >
          <option value="disabled">Desativado</option>
          <option value="handoff">Ao iniciar ou trocar de atendente — recomendado</option>
          <option value="always">Em todas as mensagens</option>
        </select>
      </label>
      <div className="rounded-lg border bg-slate-50 p-3 text-sm">
        <p className="font-medium">Exemplo no WhatsApp do cliente</p>
        <p className="mt-1 text-muted-foreground"><strong>Maria Silva · Atendente</strong><br />Olá! Vou verificar para você.</p>
        <p className="mt-2 text-xs text-muted-foreground">O papel interno (Dono, Administrador, Gestor etc.) não é exposto ao cliente. Publicamente usamos apenas “Atendente”.</p>
      </div>
      <button
        type="button"
        className="px-4 py-2 rounded bg-blue-600 text-white text-sm disabled:opacity-60"
        onClick={saveWhatsappAgentSignature}
        disabled={!whatsappAgentSignature.schemaReady || savingWhatsappAgentSignature}
      >
        {savingWhatsappAgentSignature ? 'Salvando...' : 'Salvar identificação'}
      </button>
    </div>

    <div className="rounded-xl border bg-white p-5 space-y-4 shadow-sm">
      <div>
        <h2 className="font-semibold text-lg">Conversas sem responsável no WhatsApp</h2>
        <p className="text-sm text-muted-foreground">
          Escolha quais atendentes também veem as conversas que ainda não são de ninguém: números novos que não viraram lead, contatos antigos que voltaram a escrever e mensagens que não vieram de campanha. Ao responder ou clicar em Assumir, a conversa passa a ser dela.
        </p>
        <p className="mt-1 text-xs text-muted-foreground">Cada atendente continua vendo só os próprios leads e conversas. Gestores, administradores e o dono já veem todas.</p>
      </div>
      {attendants.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum atendente ativo cadastrado nesta empresa.</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {attendants.map((attendant: any) => (
            <label key={attendant.id} className="flex items-center gap-2 rounded-md border p-2 text-sm">
              <input
                type="checkbox"
                checked={unassignedViewers.includes(attendant.id)}
                onChange={(event) => setUnassignedViewers((current) => event.target.checked
                  ? Array.from(new Set([...current, attendant.id]))
                  : current.filter((id) => id !== attendant.id))}
              />
              <span className="min-w-0 flex-1 truncate">{attendant.name}</span>
              <span className="truncate text-xs text-muted-foreground">{attendant.email}</span>
            </label>
          ))}
        </div>
      )}
      <button
        type="button"
        className="px-4 py-2 rounded bg-blue-600 text-white text-sm disabled:opacity-60"
        onClick={saveUnassignedViewers}
        disabled={savingUnassignedViewers || attendants.length === 0}
      >
        {savingUnassignedViewers ? 'Salvando...' : 'Salvar atendentes'}
      </button>
    </div>
    </>}
    {scope!=='whatsapp' && <div className="grid gap-4">
      {scope==='meta' && <div className="rounded-xl border bg-blue-50 p-5 text-sm text-blue-950"><h2 className="font-semibold mb-2">Como usar</h2><p>Configure Purchase na etapa de venda do funil. O FlipForm só envia Purchase quando existe uma compra real registrada com valor maior que zero. Você pode registrar a compra antes ou depois de mover o lead para essa etapa; cada compra recebe um identificador próprio e é enviada no máximo uma vez.</p></div>}
      <div className="rounded-xl border bg-white p-5"><h2 className="font-semibold mb-2">Últimos logs</h2><div className="space-y-2 text-sm">{visibleLogs.slice(0,6).map(log=><div key={log.id} className="flex justify-between gap-3 border-b pb-1"><span>{log.provider} · {log.eventName}{log.source ? ` · ${log.source}` : ''}</span><span className="text-right text-muted-foreground">{log.status}{log.reason ? ` · ${log.reason}` : ''}</span></div>)}{visibleLogs.length===0 && <p className="text-muted-foreground">Nenhum evento registrado ainda.</p>}</div></div>
    </div>}
  </div>;
}
