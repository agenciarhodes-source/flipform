/**
 * Finanças Junqueira API v1, partner guide 2026-11-27.
 * Pure read-only contract helpers. No network, credentials, persistence or runtime activation.
 * The exact wire schemas and inclusive/exclusive cursor semantics require staging verification.
 */
export const CESSAO_API_BASE = 'https://financas.junqueiraadv.online/api/cessao/v1';
export const CESSAO_PAGE_LIMIT = 100;
export const CESSAO_DAILY_LIMIT = 5000;
export const CESSAO_MINUTE_LIMIT = 120;

type Obj = Record<string, unknown>;
function fail(): never { throw new Error('CESSAO_INVALID_CONTRACT'); }
function obj(value: unknown): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail();
  return value as Obj;
}
function integer(value: unknown, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) return fail();
  return value;
}
function id(value: unknown): string {
  if (typeof value === 'number') return String(integer(value, 1));
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || value !== value.trim()) return fail();
  return value;
}
function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) return fail();
  return value;
}
function nullableBoolean(value: unknown): boolean | null {
  if (value === null || typeof value === 'boolean') return value;
  return fail();
}
function offerIndex(value: unknown): 1 | 2 | 3 | null {
  if (value === null || value === 1 || value === 2 || value === 3) return value;
  return fail();
}

export function casesReadPath(input: { sheetId: string; page: number; changedSince?: string }): string {
  const page = integer(input.page, 1);
  const params = new URLSearchParams({ aba: id(input.sheetId), pagina: String(page), limite: String(CESSAO_PAGE_LIMIT) });
  if (input.changedSince !== undefined) params.set('alterado_desde', timestamp(input.changedSince));
  return '/casos?' + params.toString();
}

/** This projection deliberately does not retain CPF, PIX, addresses, raw sheets or notes. */
export function readCaseMetadata(value: unknown) {
  const item = obj(value);
  const source = obj(item.source_data);
  const rawOffers = source.offers;
  if (!Array.isArray(rawOffers) || rawOffers.length > 3) return fail();
  const offersCents = rawOffers.map(offer => integer(obj(offer).cents));
  const selectedOffer = offerIndex(item.selected_offer);
  // The guide does not guarantee offers are contiguous; do not derive a selected amount by position.
  return {
    externalCaseId: id(item.id),
    externalSheetId: id(item.import_sheet_id),
    revision: integer(item.revision),
    updatedAt: timestamp(item.updated_at),
    baseCents: integer(source.base_cents),
    offersCents,
    selectedOffer,
    accepted: nullableBoolean(item.offer_accepted),
    payoutCompleted: nullableBoolean(item.payout_completed),
    payoutBeforeAssignment: nullableBoolean(item.payout_before_assignment),
  };
}
export function readCasePage(payload: unknown, requestedSheetId: string, requestedPage: number) {
  const data = obj(obj(payload).dados);
  const total = integer(data.total);
  const page = integer(data.pagina, 1);
  const limit = integer(data.limite, 1);
  if (page !== integer(requestedPage, 1) || limit > CESSAO_PAGE_LIMIT || !Array.isArray(data.itens) || data.itens.length > limit) return fail();
  const items = data.itens.map(readCaseMetadata);
  const sheetId = id(requestedSheetId);
  if (items.some(item => item.externalSheetId !== sheetId)) return fail();
  if (new Set(items.map(item => item.externalCaseId)).size !== items.length) return fail();
  if (items.length === 0 && (page - 1) * limit < total) return fail();
  return { total, page, limit, items, hasNext: page * limit < total };
}

/** Only strictly newer revisions may replace an existing external snapshot. */
export function isNewerRevision(current: number, incoming: number): boolean {
  return integer(incoming) > integer(current);
}

/** Proposed overlap; checkpoint only after all pages have been durably committed. */
export function overlapCursor(lastCommittedUpdatedAt: string): string {
  return new Date(Date.parse(timestamp(lastCommittedUpdatedAt)) - 60_000).toISOString();
}
