'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertCircle, BarChart3, CheckCircle2, CircleDollarSign, ClipboardList, Clock3, Filter, Flame, LineChart as LineChartIcon, ListChecks, MessageCircle, Printer, RefreshCw, Target, TrendingUp, Trophy, UserPlus, Users } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DashboardMetricPicker } from '@/components/dashboard-metric-picker';

type ProfileItem = { key: string; label: string; count: number; percentage: number; color: string };
type ActivityBucket = { label: string; start: string; end: string; count: number; intensity: number };
type DashboardFinancial = { revenue: any; firstPurchaseRevenue: any; recurringRevenue: any; purchases: { current: number; previous: number; delta: number; deltaPercent: number | null }; buyingCustomers: { current: number; previous: number; delta: number; deltaPercent: number | null }; recurringCustomers: { current: number; previous: number; delta: number; deltaPercent: number | null }; repurchaseRate: { current: number; previous: number; deltaPoints: number | null }; averageTicket: { currentCents: number; previousCents: number; deltaPercent: number | null }; averageLtv: { currentCents: number; previousCents: number; deltaPercent: number | null } };
type DashboardData = {
  executive: {
    activityPulse: { buckets: ActivityBucket[]; live: boolean; lastActivityAt?: string };
    revenue: { currentCents: number; previousCents: number | null; current: number; previous: number | null; deltaPercent: number | null; currency: 'BRL'; hasRevenueSource: boolean };
    financial: DashboardFinancial;
    openDeals: { current: number; previous: number | null; delta: number | null; deltaPercent: number | null };
    averageTimeToClose: { currentSeconds: number | null; previousSeconds: number | null; deltaSeconds: number | null };
    conversionRate: { current: number; previous: number | null; deltaPoints: number | null };
  };
  filters: {
    period: 'today' | '7d' | '30d' | 'custom';
    startDate: string;
    endDate: string;
    pipelineId: string | null;
    formId: string | null;
    state: string | null;
    city: string | null;
    assignedTo: string | null;
    canFilterByAssignee?: boolean;
    agents: { userId: string; name: string; email: string }[];
    pipelines: { id: string; name: string }[];
    forms: { id: string; name: string; pipelineId: string }[];
  };
  summary: { totalLeads: number; newLeads: number; inProgress: number; qualified: number; won: number; conversionRate: number; advancementRate: number; projectionTotal: number | null; variationVsPrevious: number | null };
  funnel: null | { pipelineId: string; stages: { id: string; name: string; color: string; count: number; percentage: number; advanceRate: number | null; dropOffRate: number | null; isFinal: boolean }[] };
  leadsByDay: { date: string; label: string; real: number; projected: number }[];
  revenueByDay: { date: string; label: string; revenueCents: number }[];
  projection: { total: number | null; averagePerDay: number };
  profile: { temperature: ProfileItem[]; status: ProfileItem[] };
  leadProfile: ProfileItem[];
  geo: { byState: { state: string; label: string; leads: number }[]; byCity: { state: string; city: string; leads: number }[]; selectedState: string | null; selectedCity: string | null };
  formsPerformance: { id: string; name: string; slug: string; totalLeads: number; conversionRate: number; qualificationRate: number; lastLeadAt: string | null; publicUrl: string; editUrl: string }[];
  sources: { source: string; count: number; percentage: number }[];
  teamPerformance: { userId: string; name: string; email: string; leadsReceived: number; inProgress: number; won: number; revenueCents: number; conversionRate: number; averageTicketCents: number; averageCloseTimeHours: number | null }[];
  tasks: { pending: number; overdue: number; completedToday: number; mine: number; recommendations: string[] };
};

const periodOptions = [{ value: 'today', label: 'Hoje' }, { value: '7d', label: '7 dias' }, { value: '30d', label: '30 dias' }, { value: 'custom', label: 'Personalizado' }] as const;
const DEFAULT_DASHBOARD_METRICS = ['newLeads', 'inProgress', 'qualified', 'won', 'purchases', 'customers', 'conversion', 'revenue'];

function formatDate(value: string | null) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}
function rate(value: number | null) { return value == null ? '—' : `${value}%`; }


function moneyFromCents(valueCents: number) { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(valueCents / 100); }
function formatDuration(seconds: number | null) {
  if (seconds == null) return '—';
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}min ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}min`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}
function signed(value: number | null, suffix = '') { return value == null ? 'Sem base anterior' : `${value > 0 ? '+' : ''}${value}${suffix} vs. período anterior`; }

function TeamActivityPulse({ pulse }: { pulse: DashboardData['executive']['activityPulse'] }) {
  return <Card className={cardStyle}><div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="font-heading text-base font-semibold tracking-tight text-slate-950">Pulso do dia — atividade da equipe nas últimas 24h</h2><p className="text-xs text-muted-foreground">Audit logs, movimentações de leads, tarefas, notas e eventos de tracking.</p></div><div className="inline-flex w-fit items-center gap-2 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-100"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />{pulse.live ? "Ao vivo" : "Últimas 24h"}</div></div><div className="overflow-x-auto"><div className="flex min-w-[360px] items-end gap-1 px-1 pb-2 pt-4">{pulse.buckets.map((bucket, index) => <div key={bucket.start} className="group flex min-w-2 flex-1 flex-col items-center gap-1"><div title={`${bucket.count} atividades`} className={`w-full rounded-t-md transition-all ${index > pulse.buckets.length - 5 ? 'bg-blue-600' : 'bg-blue-500/80'}`} style={{ height: `${Math.max(3, 64 * bucket.intensity)}px`, opacity: bucket.count ? 1 : 0.25 }} /><span className="h-4 text-[10px] text-muted-foreground">{index % 8 === 0 || index === pulse.buckets.length - 1 ? bucket.label : null}</span></div>)}</div></div>{pulse.lastActivityAt && <p className="mt-2 text-[11px] text-muted-foreground">Última atividade: {formatDate(pulse.lastActivityAt)}</p>}</Card>;
}

const intFormat = new Intl.NumberFormat('pt-BR');
const decimalFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const compactMoney = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1 });
const dayMs = 86400000;
const dateKey = (date: Date) => date.toISOString().slice(0, 10);
const nextDay = (key: string, offset = 1) => dateKey(new Date(Date.parse(key + 'T00:00:00Z') + offset * dayMs));
const dayLabel = (key: string) => key.slice(8, 10) + '/' + key.slice(5, 7);
const clamp = (n: number) => Math.max(0, Math.min(100, n));
const cardStyle = 'min-w-0 rounded-2xl border-slate-200 bg-white p-4 shadow-sm';
const trendStyle = 'text-xs font-medium text-blue-700';

function SectionHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1"><h2 className="font-heading text-base font-semibold tracking-tight">{title}</h2>{subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}</div>;
}

function makeDailySeries(data: DashboardData) {
  const today = dateKey(new Date());
  const start = data.filters.startDate.slice(0, 10);
  const end = data.filters.endDate.slice(0, 10);
  const monthStart = today.slice(0, 7) + '-01';
  const monthEnd = dateKey(new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)));
  const leadRows = new Map(data.leadsByDay.map(row => [row.date, row.real]));
  const revenueRows = new Map(data.revenueByDay.map(row => [row.date, row.revenueCents]));
  const actualEnd = end < today ? end : today;
  const actual = [...leadRows.keys()].filter(key => key >= start && key <= actualEnd).sort();
  const days = actual.length;
  const leadAverage = days ? data.summary.newLeads / days : null;
  const revenueAverage = days && data.executive.revenue.hasRevenueSource ? data.executive.revenue.currentCents / days : null;
  // A monthly total is only available if the selected data covers the whole month to date.
  const monthCovered = start <= monthStart && end >= today && actual.includes(today) && actual.includes(monthStart);
  const monthLeads = monthCovered ? actual.filter(key => key >= monthStart).reduce((sum, key) => sum + (leadRows.get(key) ?? 0), 0) : null;
  const monthRevenue = monthCovered && data.executive.revenue.hasRevenueSource && actual.filter(key => key >= monthStart).every(key => revenueRows.has(key)) ? actual.filter(key => key >= monthStart).reduce((sum, key) => sum + (revenueRows.get(key) ?? 0), 0) : null;
  // Do not extrapolate a single partial day or a historical interval into the current month.
  const horizon = end > today ? end : end === today && data.filters.period !== 'today' ? monthEnd : end;
  const canProject = days > 0 && actualEnd === today && horizon > today && data.filters.period !== 'today';
  const remaining = canProject ? Math.round((Date.parse(horizon) - Date.parse(today)) / dayMs) : 0;
  const customFuture = end > today;
  const projectedLeads = canProject && leadAverage !== null && (customFuture || monthLeads !== null) ? Math.round((customFuture ? data.summary.newLeads : monthLeads!) + leadAverage * remaining) : null;
  const projectedRevenue = canProject && revenueAverage !== null && (customFuture || monthRevenue !== null) ? Math.round((customFuture ? data.executive.revenue.currentCents : monthRevenue!) + revenueAverage * remaining) : null;
  type Point = { date: string; label: string; leads: number | null; revenue: number | null; leadForecast: number | null; revenueForecast: number | null };
  const points: Point[] = actual.map(key => ({
    date: key, label: dayLabel(key), leads: leadRows.get(key) ?? null,
    revenue: data.executive.revenue.hasRevenueSource ? revenueRows.get(key) ?? null : null,
    leadForecast: canProject && key === today ? leadRows.get(key) ?? null : null,
    revenueForecast: canProject && key === today && data.executive.revenue.hasRevenueSource ? revenueRows.get(key) ?? null : null,
  }));
  if (canProject) for (let i = 1; i <= remaining; i++) {
    const key = nextDay(today, i);
    points.push({ date: key, label: dayLabel(key), leads: null, revenue: null, leadForecast: leadAverage, revenueForecast: revenueAverage });
  }
  return { points, today, days, leadAverage, revenueAverage, monthRevenue, projectedLeads, projectedRevenue, customFuture, canProject };
}

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  return <div className="h-12 w-24 shrink-0 sm:w-28" aria-hidden="true"><ResponsiveContainer width="100%" height="100%"><AreaChart data={values.map(value => ({ value }))}><Area dataKey="value" type="linear" stroke="#2563EB" strokeWidth={1.8} fill="#2563EB" fillOpacity={0.10} isAnimationActive={false} /></AreaChart></ResponsiveContainer></div>;
}
function SecondaryMetric({ label, value, note, projected = false }: { label: string; value: string; note?: string; projected?: boolean }) {
  return <div className="min-w-0"><p className="text-xs leading-relaxed text-muted-foreground">{projected && <span className="mr-1 inline-block w-3 border-t-2 border-dashed border-blue-600 align-middle" />}{label}</p><p className={'mt-1 break-words font-heading text-lg font-semibold tabular-nums ' + (projected ? 'text-blue-700' : 'text-slate-950')}>{value}</p>{note && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{note}</p>}</div>;
}
function ManagerCard({ title, label, value, hint, icon: Icon, values, children }: { title: string; label: string; value: string; hint: string; icon: typeof UserPlus; values?: number[]; children: ReactNode }) {
  return <Card className={cardStyle + ' flex flex-col gap-4'}><div className="flex items-center gap-2"><span className="rounded-xl bg-blue-100 p-2 text-blue-700"><Icon className="h-4 w-4" aria-hidden="true" /></span><h3 className="font-heading text-sm font-semibold">{title}</h3></div><div className="flex min-w-0 flex-wrap items-end justify-between gap-2"><div className="min-w-0 flex-1"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-1 break-words font-heading text-3xl font-bold tracking-tight tabular-nums text-slate-950 sm:text-4xl">{value}</p><p className={'mt-1 ' + trendStyle}>{hint}</p></div>{values && <Sparkline values={values} />}</div><div className="mt-auto grid grid-cols-2 gap-3 border-t border-slate-200 pt-3">{children}</div></Card>;
}
function ManagerTop({ data, series }: { data: DashboardData; series: ReturnType<typeof makeDailySeries> }) {
  const rev = data.executive.revenue;
  const projectionLabel = series.customFuture ? 'Projetado no período' : 'Projetado no mês';
  const basis = series.canProject ? 'Pela média diária do período' : 'Sem projeção futura neste recorte';
  const revenueForecastLabel = series.customFuture ? 'Receita projetada no período' : 'Receita projetada no mês';
  return <section className="space-y-3"><SectionHeading title="Visão do gestor" subtitle={dayLabel(data.filters.startDate.slice(0,10)) + ' a ' + dayLabel(data.filters.endDate.slice(0,10)) + ' · comparação com período anterior'} /><div className="grid gap-4 lg:grid-cols-3">
    <ManagerCard title="Leads" icon={UserPlus} label="Leads no período" value={intFormat.format(data.summary.newLeads)} hint={signed(data.summary.variationVsPrevious, '%')} values={series.points.flatMap(p => p.leads === null ? [] : [p.leads])}>
      <SecondaryMetric label="Média diária" value={series.leadAverage === null ? '—' : decimalFormat.format(series.leadAverage)} />
      <SecondaryMetric label={projectionLabel} value={series.projectedLeads === null ? '—' : intFormat.format(series.projectedLeads)} note={series.canProject && series.projectedLeads === null ? 'Recorte não cobre o mês completo até hoje' : basis} projected />
    </ManagerCard>
    <ManagerCard title="Receita" icon={CircleDollarSign} label="Receita no período" value={rev.hasRevenueSource ? moneyFromCents(rev.currentCents) : '—'} hint={rev.hasRevenueSource ? signed(rev.deltaPercent, '%') : 'Sem fonte de receita configurada'} values={series.points.flatMap(p => p.revenue === null ? [] : [p.revenue])}>
      <SecondaryMetric label="Média diária" value={series.revenueAverage === null ? '—' : moneyFromCents(series.revenueAverage)} />
      <SecondaryMetric label="Receita do mês" value={series.monthRevenue === null ? '—' : moneyFromCents(series.monthRevenue)} note={series.monthRevenue === null ? 'Disponível se o recorte cobre o mês até hoje' : undefined} />
      <div className="col-span-2"><SecondaryMetric label={revenueForecastLabel} value={series.projectedRevenue === null ? '—' : moneyFromCents(series.projectedRevenue)} note={basis} projected /></div>
    </ManagerCard>
    <ManagerCard title="Atendimento" icon={MessageCircle} label="Leads em atendimento" value={intFormat.format(data.summary.inProgress)} hint="Posição atual no funil · não é volume de conversas">
      <SecondaryMetric label="Conversas iniciadas" value="—" note="Não disponível nos dados atuais" />
      <SecondaryMetric label="Atendimentos no período" value="—" note="Não disponível nos dados atuais" />
    </ManagerCard>
  </div></section>;
}
function DailyChart({ series, revenue = false, hasRevenue = true }: { series: ReturnType<typeof makeDailySeries>; revenue?: boolean; hasRevenue?: boolean }) {
  const formatter = (value: number) => revenue ? moneyFromCents(value) : decimalFormat.format(value);
  const actualKey = revenue ? 'revenue' : 'leads';
  const forecastKey = revenue ? 'revenueForecast' : 'leadForecast';
  return <Card className={cardStyle}><h3 className="font-heading text-sm font-semibold">{revenue ? 'Receita por dia' : 'Leads por dia'}</h3><p className="mb-3 text-xs text-muted-foreground">{series.canProject ? 'Realizado e estimativa diária pela média do período' : 'Realizado no período selecionado'}</p>{(revenue && !hasRevenue) || !series.days ? <div className="flex h-52 items-center justify-center text-sm text-muted-foreground">{revenue && !hasRevenue ? 'Sem fonte de receita configurada' : 'Sem dias decorridos no período'}</div> : <ResponsiveContainer width="100%" height={230}><ComposedChart data={series.points} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}><CartesianGrid vertical={false} stroke="#E2E8F0" /><XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={24} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} /><YAxis width={revenue ? 68 : 35} tickFormatter={value => revenue ? compactMoney.format(Number(value) / 100) : intFormat.format(Number(value))} allowDecimals={revenue} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} /><Tooltip labelFormatter={value => dayLabel(String(value))} formatter={value => formatter(Number(value))} /><Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: 11 }} /><Area dataKey={actualKey} name="Real" type="linear" stroke="#2563EB" strokeWidth={2} fill="#2563EB" fillOpacity={0.10} connectNulls={false} dot={series.days === 1} isAnimationActive={false} />{series.canProject && <><ReferenceLine x={series.today} stroke="#64748B" strokeDasharray="3 3" label={{ value: 'Hoje', position: 'insideTopRight', fontSize: 10 }} /><Line dataKey={forecastKey} name="Projeção" type="linear" stroke="#2563EB" strokeWidth={2} strokeDasharray="5 5" dot={false} connectNulls={false} isAnimationActive={false} /></>}</ComposedChart></ResponsiveContainer>}</Card>;
}
function FunnelPanel({ data }: { data: DashboardData }) {
  const stages = data.funnel?.stages ?? [];
  const max = Math.max(1, ...stages.map(stage => stage.count));
  const avgDelta = data.executive.averageTimeToClose.deltaSeconds;
  return <section className="space-y-3"><SectionHeading title="Funil e conversão" subtitle="Etapas do pipeline selecionado e desempenho comercial" /><div className="grid items-start gap-4 xl:grid-cols-[1.65fr_1fr]"><Card className={cardStyle}><h3 className="font-heading text-sm font-semibold">Etapas do funil</h3><p className="mb-4 text-xs text-muted-foreground">Contagens e taxas de avanço das etapas cadastradas.</p>{!stages.length ? <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">Selecione um pipeline ou formulário para visualizar o funil.</p> : <div className="space-y-3">{stages.map(stage => <div key={stage.id} className="grid grid-cols-[minmax(72px,1fr)_minmax(70px,3fr)_auto] items-center gap-2 text-xs"><span className="break-words font-medium"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: stage.color }} />{stage.name}</span><div className="relative h-6 overflow-hidden rounded-md bg-blue-50"><div className={'h-full rounded-md ' + (stage.isFinal ? 'bg-brand-900' : 'bg-blue-600')} style={{width: clamp(stage.count / max * 100) + '%'}} /><span className="absolute inset-y-0 left-2 flex items-center font-semibold text-slate-950 [text-shadow:0_0_4px_white,0_0_4px_white,0_0_4px_white]">{stage.count}</span></div><div className="text-right text-muted-foreground" title={'Queda: ' + rate(stage.dropOffRate) + ' · do total: ' + stage.percentage + '%'}>{rate(stage.advanceRate)}<span className="block text-[10px]">avanço</span></div></div>)}</div>}</Card><div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-1"><Card className={cardStyle}><SecondaryMetric label="Taxa de conversão" value={data.executive.conversionRate.current + '%'} note={signed(data.executive.conversionRate.deltaPoints, ' p.p.')} /></Card><Card className={cardStyle}><SecondaryMetric label="Tempo médio até fechamento" value={formatDuration(data.executive.averageTimeToClose.currentSeconds)} note={avgDelta === null ? 'Sem base anterior' : (avgDelta < 0 ? '↓ ' : '↑ ') + formatDuration(Math.abs(avgDelta)) + ' vs. período anterior'} /></Card><Card className={cardStyle}><SecondaryMetric label="Negócios em aberto" value={intFormat.format(data.executive.openDeals.current)} note={signed(data.executive.openDeals.deltaPercent, '%')} /></Card></div></div></section>;
}
function FinancialPanel({ data }: { data: DashboardData }) {
  const f = data.executive.financial;
  const hasRevenue = data.executive.revenue.hasRevenueSource;
  const metrics = [
    { label: 'Compras', value: hasRevenue ? intFormat.format(f.purchases.current) : '—', note: signed(f.purchases.delta) },
    { label: 'Clientes compradores', value: hasRevenue ? intFormat.format(f.buyingCustomers.current) : '—', note: signed(f.buyingCustomers.delta) },
    { label: 'Ticket médio', value: hasRevenue && f.purchases.current > 0 ? moneyFromCents(f.averageTicket.currentCents) : '—', note: signed(f.averageTicket.deltaPercent, '%') },
    { label: 'Receita recorrente', value: hasRevenue ? moneyFromCents(f.recurringRevenue.currentCents) : '—', note: signed(f.recurringRevenue.deltaPercent, '%') },
    { label: 'Taxa de recompra', value: hasRevenue ? f.repurchaseRate.current + '%' : '—', note: signed(f.repurchaseRate.deltaPoints, ' p.p.') },
  ];
  return <section className="space-y-3"><SectionHeading title="Financeiro do período" subtitle="Vendas registradas nos leads" /><div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{metrics.map(m => <Card key={m.label} className={cardStyle}><SecondaryMetric label={m.label} value={m.value} note={hasRevenue ? m.note : 'Sem fonte de receita'} /></Card>)}</div></section>;
}
function ProfilePanel({ title, rows }: { title: string; rows: ProfileItem[] }) {
  // These existing API categories can overlap (closed leads may also appear as hot).
  // Independent bars preserve the counts without implying mutually exclusive shares.
  const max = Math.max(1, ...rows.map(row => row.count));
  return <Card className={cardStyle}><h3 className="font-heading text-sm font-semibold">{title}</h3><p className="mb-4 text-xs text-muted-foreground">Contagem por categoria · categorias podem se sobrepor.</p><div className="space-y-3">{rows.map(row => <div key={row.key} className="grid grid-cols-[minmax(82px,1fr)_minmax(60px,3fr)_auto] items-center gap-3 text-xs"><span>{row.label}</span><div className="h-2.5 rounded-full bg-slate-100"><div className="h-full rounded-full" style={{width: clamp(row.count / max * 100) + '%', backgroundColor: row.color}} /></div><strong className="tabular-nums">{row.count}</strong></div>)}</div></Card>;
}

function MetricCard({ title, value, hint, icon: Icon, tone = 'blue' }: { title: string; value: string | number; hint?: string; icon: any; tone?: 'blue' | 'green' | 'amber' | 'red' | 'purple' }) {
  const tones = { blue: 'from-blue-50 to-sky-50 text-blue-700 border-blue-100', green: 'from-emerald-50 to-green-50 text-emerald-700 border-emerald-100', amber: 'from-amber-50 to-orange-50 text-amber-700 border-amber-100', red: 'from-rose-50 to-red-50 text-rose-700 border-rose-100', purple: 'from-violet-50 to-purple-50 text-violet-700 border-violet-100' }[tone];
  return <Card className="min-w-0 rounded-2xl border-slate-200 bg-white p-3 shadow-sm"><div className="flex items-start justify-between gap-2"><div><p className="text-xs font-medium text-muted-foreground">{title}</p><p className="mt-1 text-2xl font-bold tracking-tight">{value}</p>{hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}</div><div className={`rounded-xl border p-2 ${tones}`}><Icon className="h-4 w-4" /></div></div></Card>;
}
function Skeleton() { return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">{Array.from({ length: 7 }).map((_, i) => <Card key={i} className="h-24 animate-pulse bg-muted/50" />)}</div>; }

function GeoPanel({ data, state, setState, city, setCity }: { data: DashboardData; state: string; setState: (v: string) => void; city: string; setCity: (v: string) => void }) {
  const max = Math.max(1, ...data.geo.byState.map((row) => row.leads));
  const cities = data.geo.byCity;
  return <Card className={cardStyle}><div className="mb-3 flex flex-col gap-2"><div><h2 className="font-heading text-sm font-semibold">Mapa de leads</h2><p className="text-xs text-muted-foreground">Distribuição por UF e cidade.</p></div><div className="flex gap-2"><select value={state} onChange={(e) => { setState(e.target.value); setCity(''); }} className="rounded-lg border bg-white px-2 py-1.5 text-xs"><option value="">Estado</option>{data.geo.byState.map((row) => <option key={row.state} value={row.state}>{row.state}</option>)}</select><select value={city} onChange={(e) => setCity(e.target.value)} disabled={!state} className="rounded-lg border bg-white px-2 py-1.5 text-xs disabled:opacity-50"><option value="">Cidade</option>{cities.map((row) => <option key={`${row.state}-${row.city}`} value={row.city}>{row.city}</option>)}</select></div></div>{data.geo.byState.length === 0 ? <div className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">Ainda não há informações de cidade/estado nos leads.</div> : <div className="grid gap-4 sm:grid-cols-[1.1fr_0.9fr]"><div className="grid grid-cols-9 gap-1 self-start" aria-label="Mapa esquemático de UFs">{[
  ['', '', 'RR', '', 'AP', '', '', '', ''],
  ['', 'AM', '', 'PA', 'MA', 'CE', 'RN', '', ''],
  ['AC', 'RO', 'MT', 'TO', 'PI', 'PE', 'PB', '', ''],
  ['', 'MS', 'GO', 'DF', 'BA', 'SE', 'AL', '', ''],
  ['', '', 'PR', 'SP', 'MG', 'ES', '', '', ''],
  ['', '', 'SC', '', 'RJ', '', '', '', ''],
  ['', '', 'RS', '', '', '', '', '', ''],
].flat().map((uf, index) => { const count = data.geo.byState.find(row => row.state === uf)?.leads ?? 0; return uf ? <button key={uf} type="button" aria-label={uf + ': ' + count + ' leads'} aria-pressed={state === uf} title={uf + ': ' + count + ' leads'} onClick={() => { setState(uf === state ? '' : uf); setCity(''); }} className="aspect-square min-w-0 rounded-md text-[9px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" style={{backgroundColor: count ? 'rgba(37, 99, 235, ' + (0.13 + 0.87 * count / max) + ')' : '#F1F5F9', color: count / max > 0.60 ? '#FFFFFF' : '#1E3A8A', outline: state === uf ? '2px solid #1E3A8A' : undefined}}>{uf}</button> : <span key={'empty-' + index} />; })}</div><div className="space-y-2"><p className="text-xs font-semibold uppercase text-muted-foreground">Ranking por cidade</p>{cities.length === 0 ? data.geo.byState.slice(0, 8).map((row) => <div key={row.state} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm"><span>{row.label}</span><strong>{row.leads}</strong></div>) : cities.map((row) => <div key={`${row.state}-${row.city}`} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm"><span>{row.city} · {row.state}</span><strong>{row.leads}</strong></div>)}</div></div>}</Card>;
}

export default function DashboardPage() {
  const [period, setPeriod] = useState<'today' | '7d' | '30d' | 'custom'>('30d');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [pipelineId, setPipelineId] = useState('');
  const [formId, setFormId] = useState('');
  const [state, setState] = useState('');
  const [city, setCity] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [selectedMetricKeys, setSelectedMetricKeys] = useState<string[]>(DEFAULT_DASHBOARD_METRICS);
  const [metricPreferencesReady, setMetricPreferencesReady] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('flipform-dashboard-metrics-v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setSelectedMetricKeys(parsed.filter((item) => typeof item === 'string').slice(0, 8));
      }
    } catch {}
    setMetricPreferencesReady(true);
  }, []);

  useEffect(() => {
    if (!metricPreferencesReady) return;
    try { window.localStorage.setItem('flipform-dashboard-metrics-v1', JSON.stringify(selectedMetricKeys.slice(0, 8))); } catch {}
  }, [selectedMetricKeys, metricPreferencesReady]);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    setLoading(true); setError('');
    const params = new URLSearchParams({ period });
    if (period === 'custom') { if (startDate) params.set('startDate', startDate); if (endDate) params.set('endDate', endDate); }
    if (pipelineId) params.set('pipelineId', pipelineId);
    if (formId) params.set('formId', formId);
    if (state) params.set('state', state);
    if (city) params.set('city', city);
    if (assignedTo) params.set('assignedTo', assignedTo);
    window.history.replaceState(null, '', `/dashboard?${params.toString()}`);
    fetch(`/api/dashboard?${params.toString()}`, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error((await response.json()).error || 'Erro ao carregar dashboard');
      return response.json();
    }).then(setData).catch((err) => { if (err.name !== 'AbortError') setError('Não foi possível carregar o dashboard.'); else setError('Não foi possível carregar o dashboard.'); }).finally(() => { clearTimeout(timeout); setLoading(false); });
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [period, startDate, endDate, pipelineId, formId, state, city, assignedTo, retry]);

  const dailySeries = useMemo(() => data ? makeDailySeries(data) : null, [data]);
  const hasData = (data?.summary.totalLeads || 0) > 0;
  const formOptions = useMemo(() => data?.filters.forms.filter((form) => !pipelineId || form.pipelineId === pipelineId) || [], [data, pipelineId]);
  const metricCatalog = useMemo(() => {
    if (!data) return [];
    const base = [
      { key: 'totalLeads', label: 'Total de leads', value: data.summary.totalLeads, icon: Users, tone: 'blue' as const },
      { key: 'newLeads', label: 'Novos leads', value: data.summary.newLeads, icon: UserPlus, tone: 'blue' as const },
      { key: 'inProgress', label: 'Em atendimento', value: data.summary.inProgress, icon: ClipboardList, tone: 'amber' as const },
      { key: 'qualified', label: 'Qualificados', value: data.summary.qualified, icon: Flame, tone: 'purple' as const },
      { key: 'won', label: 'Fechamentos', value: data.summary.won, icon: Trophy, tone: 'green' as const },
      { key: 'purchases', label: 'Compras', value: data.executive.financial.purchases.current, icon: CircleDollarSign, tone: 'green' as const },
      { key: 'customers', label: 'Clientes', value: data.executive.financial.buyingCustomers.current, icon: Users, tone: 'blue' as const },
      { key: 'conversion', label: 'Conversão', value: `${data.summary.conversionRate}%`, icon: TrendingUp, tone: 'green' as const },
      { key: 'advancement', label: 'Taxa de avanço', value: `${data.summary.advancementRate}%`, icon: Target, tone: 'blue' as const },
      { key: 'revenue', label: 'Receita', value: moneyFromCents(data.executive.revenue.currentCents), icon: CircleDollarSign, tone: 'green' as const },
      { key: 'ticket', label: 'Ticket médio', value: moneyFromCents(data.executive.financial.averageTicket.currentCents), icon: TrendingUp, tone: 'blue' as const },
      { key: 'repurchase', label: 'Taxa de recompra', value: `${data.executive.financial.repurchaseRate.current}%`, icon: RefreshCw, tone: 'purple' as const },
      ...(data.funnel?.stages || []).map((stage) => ({ key: `stage:${stage.id}`, label: stage.name, value: stage.count, icon: Target, tone: stage.isFinal ? 'green' as const : 'blue' as const })),
    ];
    return base;
  }, [data]);
  const selectedMetrics = selectedMetricKeys.map((key) => metricCatalog.find((metric) => metric.key === key)).filter(Boolean) as typeof metricCatalog;

  // The printable report opens in its own tab with the same filters, laid out for A4 and PDF.
  const openPrintReport = () => {
    const params = new URLSearchParams({ period });
    if (period === 'custom') { if (startDate) params.set('startDate', startDate); if (endDate) params.set('endDate', endDate); }
    if (pipelineId) params.set('pipelineId', pipelineId);
    if (formId) params.set('formId', formId);
    if (state) params.set('state', state);
    if (city) params.set('city', city);
    if (assignedTo) params.set('assignedTo', assignedTo);
    window.open(`/report/dashboard?${params.toString()}`, '_blank', 'noopener');
  };

  return <div className="dashboard-print-page space-y-4 p-3 lg:p-5 animate-fade-in">
    <style jsx global>{`
      @media print {
        body:has(.dashboard-print-page) aside,
        body:has(.dashboard-print-page) header,
        body:has(.dashboard-print-page) .dashboard-print-hide,
        body:has(.dashboard-print-page) .dashboard-metric-picker { display: none !important; }
        body:has(.dashboard-print-page) aside + div { padding-left: 0 !important; }
        body:has(.dashboard-print-page) main { overflow: visible !important; }
        body:has(.dashboard-print-page) .dashboard-print-page { padding: 0 !important; }
        body:has(.dashboard-print-page) .shadow-sm,
        body:has(.dashboard-print-page) .shadow-lg { box-shadow: none !important; }
      }
    `}</style>
    <div className="overflow-hidden rounded-2xl border bg-gradient-to-br from-slate-950 via-brand-900 to-blue-700 p-4 text-white shadow-lg"><div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between"><div><div className="mb-2 inline-flex items-center gap-2 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium ring-1 ring-white/20"><BarChart3 className="h-3 w-3" /> Dashboard executivo</div><h1 className="font-heading text-2xl font-bold">Dashboard</h1><p className="mt-1 text-xs text-blue-100">Leads, funil e desempenho comercial.</p><Button type="button" size="sm" variant="secondary" className="dashboard-print-hide mt-3 w-fit" onClick={openPrintReport}><Printer className="mr-1.5 h-3.5 w-3.5" />Imprimir / Salvar PDF</Button></div><div className="dashboard-print-hide grid gap-2 rounded-xl bg-white/10 p-2 ring-1 ring-white/20 sm:grid-cols-5 xl:grid-cols-8"><label className="space-y-1 text-[11px] font-medium text-blue-100"><span>Período</span><select value={period} onChange={(e) => setPeriod(e.target.value as any)} className="w-full rounded-lg bg-white px-2 py-1.5 text-xs text-slate-900">{periodOptions.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select></label>{period === 'custom' && <><label className="space-y-1 text-[11px] font-medium text-blue-100"><span>Data inicial</span><input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full rounded-lg bg-white px-2 py-1.5 text-xs text-slate-900" /></label><label className="space-y-1 text-[11px] font-medium text-blue-100"><span>Data final</span><input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-full rounded-lg bg-white px-2 py-1.5 text-xs text-slate-900" /></label></>}<label className="space-y-1 text-[11px] font-medium text-blue-100"><span>Pipeline</span><select value={pipelineId} onChange={(e) => { setPipelineId(e.target.value); setFormId(''); }} className="w-full rounded-lg bg-white px-2 py-1.5 text-xs text-slate-900"><option value="">Todos</option>{data?.filters.pipelines.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label className="space-y-1 text-[11px] font-medium text-blue-100"><span>Formulário</span><select value={formId} onChange={(e) => setFormId(e.target.value)} className="w-full rounded-lg bg-white px-2 py-1.5 text-xs text-slate-900"><option value="">Todos</option>{formOptions.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label><label className="space-y-1 text-[11px] font-medium text-blue-100"><span>Estado</span><select value={state} onChange={(e) => { setState(e.target.value); setCity(''); }} className="w-full rounded-lg bg-white px-2 py-1.5 text-xs text-slate-900"><option value="">Todos</option>{data?.geo.byState.map((s) => <option key={s.state} value={s.state}>{s.state}</option>)}</select></label><label className="space-y-1 text-[11px] font-medium text-blue-100"><span>Cidade</span><select value={city} onChange={(e) => setCity(e.target.value)} disabled={!state} className="w-full rounded-lg bg-white px-2 py-1.5 text-xs text-slate-900 disabled:opacity-60"><option value="">Todas</option>{data?.geo.byCity.map((c) => <option key={`${c.state}-${c.city}`} value={c.city}>{c.city}</option>)}</select></label>{data?.filters.canFilterByAssignee ? <label className="space-y-1 text-[11px] font-medium text-blue-100"><span>Vendedor</span><select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} disabled={!data.filters.agents.length} className="w-full rounded-lg bg-white px-2 py-1.5 text-xs text-slate-900 disabled:opacity-60"><option value="">{data.filters.agents.length ? 'Todos' : 'Nenhum vendedor cadastrado'}</option>{data.filters.agents.map((a) => <option key={a.userId} value={a.userId}>{a.name}</option>)}</select></label> : data ? <div className="self-end rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-blue-100 ring-1 ring-white/20">Meu desempenho</div> : null}</div></div></div>

    {loading && <Skeleton />}
    {error && <Card className="flex items-center justify-between gap-3 border-red-200 bg-red-50 p-4 text-red-700"><span className="flex items-center gap-2"><AlertCircle className="h-4 w-4" />{error}</span><Button size="sm" variant="outline" onClick={() => setRetry((value) => value + 1)}><RefreshCw className="mr-2 h-3.5 w-3.5" />Tentar novamente</Button></Card>}
    {!loading && !error && data && !hasData && <Card className="p-6 text-center"><Filter className="mx-auto mb-2 h-7 w-7 text-muted-foreground" /><p className="font-medium">Ainda não há leads suficientes para gerar métricas.</p><p className="text-sm text-muted-foreground">Crie e divulgue formulários para visualizar o desempenho aqui.</p></Card>}

    {data && !loading && !error && dailySeries && <>
      <ManagerTop data={data} series={dailySeries} />
      <div className="grid gap-4 xl:grid-cols-2"><DailyChart series={dailySeries} /><DailyChart series={dailySeries} revenue hasRevenue={data.executive.revenue.hasRevenueSource} /></div>
      <FunnelPanel data={data} />
      {data.teamPerformance.length > 0 && <Card className={cardStyle}><h2 className="font-heading text-base font-semibold">Performance por vendedor</h2><p className="mb-3 text-xs text-muted-foreground">Ordenado por receita no período. Em atendimento indica leads, não conversas.</p><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead className="text-left text-xs text-muted-foreground"><tr><th className="py-2">Vendedor</th><th>Leads recebidos</th><th>Em atendimento</th><th>Fechamentos</th><th>Receita</th><th>Conversão</th><th>Ticket médio</th><th>Tempo médio até fechamento</th></tr></thead><tbody>{[...data.teamPerformance].sort((a,b) => b.revenueCents - a.revenueCents).map((seller) => <tr key={seller.userId} className="border-t"><td className="py-2.5 font-medium">{seller.name}</td><td>{seller.leadsReceived}</td><td>{seller.inProgress}</td><td>{seller.won}</td><td><div className="flex items-center justify-end gap-2 whitespace-nowrap"><span aria-hidden="true" className="h-1.5 w-16 rounded-full bg-slate-100"><span className="block h-full rounded-full bg-blue-600" style={{width: clamp(seller.revenueCents / Math.max(1, ...data.teamPerformance.map(row => row.revenueCents)) * 100) + "%"}} /></span>{moneyFromCents(seller.revenueCents)}</div></td><td>{seller.conversionRate}%</td><td>{moneyFromCents(seller.averageTicketCents)}</td><td>{seller.averageCloseTimeHours == null ? '—' : `${seller.averageCloseTimeHours}h`}</td></tr>)}</tbody></table></div></Card>}
      <section className="space-y-3"><SectionHeading title="Origem, formulários e região" subtitle="De onde vêm os leads do período" /><div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        <Card className={cardStyle}><h3 className="font-heading text-sm font-semibold">Origem dos leads</h3><p className="mb-4 text-xs text-muted-foreground">Leads por canal de entrada</p><div className="space-y-3">{[...data.sources].sort((a,b) => b.count-a.count).map(source => <div key={source.source} className="grid grid-cols-[minmax(70px,1fr)_minmax(50px,2fr)_auto] items-center gap-2 text-xs"><span className="break-words">{source.source}</span><div className="h-2.5 rounded-full bg-blue-50"><div className="h-full rounded-full bg-blue-600" style={{width: clamp(source.count / Math.max(1,...data.sources.map(row => row.count)) * 100) + '%'}} /></div><span className="whitespace-nowrap tabular-nums">{source.count} · {source.percentage}%</span></div>)}{!data.sources.length && <p className="text-sm text-muted-foreground">Sem origens registradas no período.</p>}</div></Card>
        <Card className={cardStyle}><h2 className="font-heading text-base font-semibold">Performance por formulário</h2><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[510px] text-xs"><thead className="text-left text-xs text-muted-foreground"><tr><th className="py-2">Formulário</th><th>Leads</th><th>Conversão</th><th>Qualificação</th><th>Último lead</th><th className="text-right">Ações</th></tr></thead><tbody>{data.formsPerformance.map((form) => <tr key={form.id} className="border-t"><td className="py-2.5 font-medium">{form.name}</td><td>{form.totalLeads}</td><td>{form.conversionRate}%</td><td>{form.qualificationRate}%</td><td>{formatDate(form.lastLeadAt)}</td><td className="space-x-2 text-right"><Button asChild size="sm" variant="outline"><Link href={form.publicUrl}>Abrir</Link></Button><Button asChild size="sm"><Link href={form.editUrl}>Editar</Link></Button></td></tr>)}</tbody></table></div></Card>
        <GeoPanel data={data} state={state} setState={setState} city={city} setCity={setCity} />
      </div></section>
      <FinancialPanel data={data} />
      <div className="grid gap-4 xl:grid-cols-2"><ProfilePanel title="Perfil dos leads" rows={data.profile.temperature} /><ProfilePanel title="Perfil por status" rows={data.profile.status} /></div>
      <section className="space-y-3"><SectionHeading title="Operação de hoje" subtitle="Atividade e o que precisa de ação" /><div className="grid items-start gap-4 xl:grid-cols-[1.6fr_1fr]"><TeamActivityPulse pulse={data.executive.activityPulse} /><Card className={cardStyle}><h3 className="mb-3 font-heading text-sm font-semibold">Tarefas</h3><div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4"><MetricCard title="Pendentes" value={data.tasks.pending} icon={ListChecks} /><MetricCard title="Vencidas" value={data.tasks.overdue} icon={AlertCircle} tone="red" /><MetricCard title="Concluídas hoje" value={data.tasks.completedToday} icon={CheckCircle2} tone="green" /><MetricCard title="Minhas" value={data.tasks.mine} icon={LineChartIcon} tone="amber" /></div>{data.tasks.recommendations.length > 0 && <div className="mt-4"><h4 className="text-xs font-semibold">Próximas ações recomendadas</h4><ol className="mt-2 space-y-2">{data.tasks.recommendations.map((item,index) => <li key={item} className="flex items-start gap-2 rounded-lg bg-slate-50 p-2 text-xs"><span className="rounded-md bg-blue-100 px-1.5 py-0.5 font-semibold text-blue-700">{index+1}</span><span>{item}</span></li>)}</ol></div>}</Card></div></section>
            <section className="space-y-3">
        <DashboardMetricPicker
          options={metricCatalog.map((metric) => ({ key: metric.key, label: metric.label, description: metric.key.startsWith('stage:') ? 'Etapa cadastrada no funil selecionado.' : 'Indicador comercial do Dashboard.' }))}
          selected={selectedMetricKeys}
          onChange={setSelectedMetricKeys}
          defaults={DEFAULT_DASHBOARD_METRICS}
          max={8}
        />
        <div>
          <div className="mb-2 flex items-end justify-between gap-3"><div><h2 className="font-heading text-base font-semibold">Métricas da minha visão</h2><p className="text-xs text-muted-foreground">Blocos personalizados salvos neste navegador.</p></div><span className="dashboard-print-hide text-xs text-muted-foreground">{selectedMetrics.length}/8 blocos visíveis</span></div>
          {selectedMetrics.length ? <div className="grid grid-cols-2 gap-3 md:grid-cols-4 2xl:grid-cols-8">{selectedMetrics.map((metric) => <MetricCard key={metric.key} title={metric.label} value={metric.value} icon={metric.icon} tone={metric.tone} />)}</div> : <Card className="border-dashed p-5 text-center text-sm text-muted-foreground">Use “Personalizar métricas” para adicionar até 8 blocos à sua visão.</Card>}
        </div>
      </section>
    </>}
  </div>;
}
