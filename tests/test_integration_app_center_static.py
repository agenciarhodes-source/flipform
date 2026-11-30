from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def read(p):return (ROOT/p).read_text(encoding='utf-8')
def test_catalog_links_open_isolated_app_views():
    page=read('app/(app)/integrations/page.tsx')
    tiles=read('app/(app)/integrations/connection-catalog.tsx')
    assert "if (!selected) return" in page
    assert "entries.find(item=>item.id===selected)" in page
    assert "if (params.app !== undefined && !app && !nativeApi)" in page
    assert "href={'/integrations?app='+encodeURIComponent(app.id)}" in tiles
    assert "href={'#' + anchor}" not in tiles
    assert "CatalogAppIcon" in tiles
    for app in ['whatsapp','instagram','meta-ads','google-ads','gojus','asaas']:
        assert "selected==='"+app+"'" in page
    assert "!inboxOnly && <IntegrationsClient" in page
def test_provider_scoped_save_is_additive_and_permission_checked():
    route=read('app/api/integrations/route.ts')
    assert "export const PUT = withPermission('INTEGRATIONS_EDIT'" in route
    assert "export const PATCH = withPermission('INTEGRATIONS_EDIT'" in route
    assert "scopedWriteData(body.scope,body.settings" in route
    assert "where:{tenantId:session.tenantId}" in route
    client=read('app/(app)/integrations/integrations-client.tsx')
    assert "settings:scopedSettingsPayload(scope,settings)" in client
    assert "scope==='whatsapp'" in client
    assert "allowedProviders.some(p=>p.value===event.provider)" in client
def test_oauth_and_legacy_api_return_to_app():
    assert '/integrations?app=meta-ads&meta=' in read('app/api/integrations/meta/callback/route.ts')
    assert '/integrations?app=instagram&instagram=' in read('app/api/integrations/instagram/callback/route.ts')
    assert '/integrations?app=flipform-api' in read('app/(app)/developer-api/page.tsx')
