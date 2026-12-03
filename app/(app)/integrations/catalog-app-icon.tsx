import { Instagram, MessageCircle, Music2, Search, Store, Bot, Users, CalendarDays, Landmark, Wallet, Boxes, Code2, Puzzle, Megaphone } from 'lucide-react';
import { ICON_TONES } from '@/lib/integration-catalog/catalog';
import { iconUrl, type PresentedApp } from '@/lib/integration-catalog/presentation';
const generic = {whatsapp:MessageCircle,instagram:Instagram,tiktok:Music2,'google-search':Search,'google-business':Store,'chatgpt-ads':Bot,crm:Users,agenda:CalendarDays,erp:Boxes,asaas:Wallet,'cessao-credit':Wallet,other:Landmark,'flipform-api':Code2,'google-ads':Megaphone};
export function CatalogAppIcon({app}:{app:PresentedApp}) {
  const custom=iconUrl(app);
  const Icon=generic[app.id as keyof typeof generic] || Puzzle;
  return <span aria-hidden="true" className={'w-12 h-12 rounded-xl flex items-center justify-center shrink-0 '+(ICON_TONES[app.tone] || ICON_TONES.neutral)}>
    {custom ? <img src={custom} alt="" className="w-full h-full object-contain rounded-xl"/> :
      app.id==='gojus' ? <img src="/gojus-logo.svg" alt="" className="w-full h-full object-contain rounded-xl bg-white p-1"/> :
      app.id==='meta-ads' ? <svg viewBox="0 0 32 32" className="w-8 h-8" fill="none" stroke="#0866ff" strokeWidth="3.4" strokeLinecap="round"><path d="M4 21C4 5 12 4 17 14l5 8c4 7 8 2 6-7C25 3 20 4 15 14l-5 8c-4 7-7 4-6-1Z"/></svg> :
      app.id==='google-ads' ? <svg viewBox="0 0 32 32" className="w-8 h-8"><path d="M13 5L3 22a5 5 0 0 0 9 5l10-17z" fill="#FBBC04"/><path d="M13 5a5 5 0 0 1 9 0l9 17a5 5 0 0 1-9 5z" fill="#4285F4"/><circle cx="7.5" cy="25" r="5" fill="#34A853"/></svg> :
      <Icon className="h-7 w-7" />}
  </span>;
}
