import { CESSAO_API_BASE, casesReadPath, readCasePage } from './partner-read-contract';

/** No default transport: caller must supply an approved server-side egress adapter.
 * Never connect this client to a browser, job, or live credential before release approval.
 */
export type ReadTransport = (request: Readonly<{
  url: string; method: 'GET'; headers: Readonly<Record<string,string>>;
  maxBytes: number; timeoutMs: number; redirect: 'error';
}>) => Promise<{ status: number; body: unknown; retryAfter?: string | null }>;
export class PartnerReadError extends Error {
  constructor(public readonly code: string, public readonly retryAfterSeconds?: number) { super(code); }
}
export function validPartnerKey(key: unknown): key is string {
  // Format from guide; alphabet deliberately limited to printable token characters pending OpenAPI verification.
  return typeof key === 'string' && /^fjc_[A-Za-z0-9_-]{12}_[A-Za-z0-9_-]{64}$/.test(key);
}
function unwrap(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value,'dados')) throw new PartnerReadError('INVALID_ENVELOPE');
  return (value as Record<string,unknown>).dados;
}
function retrySeconds(value: string | null | undefined): number | undefined {
  if (!value || !/^\d{1,8}$/.test(value)) return undefined;
  return Number(value);
}
export function createPartnerReadClient(input: { key: string; transport: ReadTransport; budget: number }) {
  if (!validPartnerKey(input.key) || !Number.isSafeInteger(input.budget) || input.budget < 1 || input.budget > 100) throw new PartnerReadError('INVALID_CLIENT_CONFIG');
  let remaining = input.budget;
  async function get(path: string) {
    if (remaining < 1) throw new PartnerReadError('RUN_BUDGET_EXHAUSTED');
    remaining--;
    let response: Awaited<ReturnType<ReadTransport>>;
    try {
      response = await input.transport({ url: CESSAO_API_BASE + path, method:'GET',
        headers: { 'X-API-Key': input.key, Accept: 'application/json' },
        maxBytes: 2 * 1024 * 1024, timeoutMs: 15000, redirect:'error' });
    } catch { throw new PartnerReadError('TRANSPORT_FAILED'); }
    if (response.status === 429) throw new PartnerReadError('RATE_LIMITED', retrySeconds(response.retryAfter));
    if (response.status === 401) throw new PartnerReadError('INVALID_CREDENTIAL');
    if (response.status === 403) throw new PartnerReadError('INSUFFICIENT_SCOPE');
    if (response.status === 404) throw new PartnerReadError('NOT_FOUND_OR_NOT_AUTHORIZED');
    if ([502,503,504].includes(response.status)) throw new PartnerReadError('UPSTREAM_UNAVAILABLE');
    if (response.status !== 200) throw new PartnerReadError('UNEXPECTED_STATUS');
    return response.body;
  }
  return {
    remaining: () => remaining,
    me: async () => unwrap(await get('/me')),
    sheets: async () => unwrap(await get('/abas')),
    situations: async () => unwrap(await get('/situacoes')),
    cases: async (query: {sheetId:string;page:number;changedSince?:string}) =>
      readCasePage(await get(casesReadPath(query)),query.sheetId,query.page),
  };
}
export type PartnerReadClient = ReturnType<typeof createPartnerReadClient>;
/** In-memory preview only. No checkpoint is committed here; caller must persist atomically.
 * Detect unstable pagination or duplicates and abort rather than silently lose records.
 */
export async function previewCaseBatch(client: PartnerReadClient, input: {
  sheetId:string; changedSince?:string; maxPages:number;
}) {
  if (!Number.isSafeInteger(input.maxPages) || input.maxPages < 1 || input.maxPages > 50) throw new PartnerReadError('INVALID_PAGE_BUDGET');
  type Item = Awaited<ReturnType<PartnerReadClient['cases']>>['items'][number];
  const cases: Item[] = [];
  const seen = new Set<string>();
  let total: number | undefined, limit: number | undefined;
  let newest: string | null = null;
  for (let page=1;page<=input.maxPages;page++) {
    const response = await client.cases({sheetId:input.sheetId,changedSince:input.changedSince,page});
    if (total !== undefined && (response.total !== total || response.limit !== limit)) throw new PartnerReadError('UNSTABLE_PAGINATION');
    total=response.total; limit=response.limit;
    for (const item of response.items) {
      if (seen.has(item.externalCaseId)) throw new PartnerReadError('DUPLICATE_CASE_IN_BATCH');
      seen.add(item.externalCaseId);
      cases.push(item);
      if (!newest || Date.parse(item.updatedAt)>Date.parse(newest)) newest=item.updatedAt;
    }
    if (!response.hasNext) {
      if (cases.length !== total) throw new PartnerReadError('INCOMPLETE_BATCH');
      return { cases, candidateCheckpoint:newest, total };
    }
  }
  throw new PartnerReadError('PAGE_BUDGET_EXHAUSTED');
}
