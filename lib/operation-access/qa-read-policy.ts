/** Local PostgreSQL QA only. Hosted deployments must never expose this route. */
type Env = Readonly<Record<string, string | undefined>>;
export function isDisposableOperationDb(value: string | undefined): boolean {
  try {
    const u = new URL(value || '');
    return ['postgresql:', 'postgres:'].includes(u.protocol) && u.hostname === '127.0.0.1' &&
      u.port === '5432' && u.pathname === '/flipform_ci' && u.username === 'postgres' &&
      !u.hash && [...u.searchParams.keys()].every(k => k === 'schema') &&
      (!u.searchParams.has('schema') || u.searchParams.get('schema') === 'public');
  } catch { return false; }
}
export function operationQaAllowed(env: Env, hostname: string): boolean {
  return env.CI === 'true' && env.CC02_OPERATION_QA_ENABLED === '1' &&
    env.VERCEL !== '1' && !env.VERCEL_ENV &&
    ['localhost', '127.0.0.1'].includes(hostname) &&
    isDisposableOperationDb(env.DATABASE_URL) &&
    isDisposableOperationDb(env.DIRECT_URL);
}
export type ReadQuery = { resource: 'pipelines' | 'leads' | 'conversations'; id?: string };
export function parseOperationReadQuery(params: URLSearchParams): ReadQuery | null {
  if ([...params.keys()].some(k => k !== 'resource' && k !== 'id') ||
      params.getAll('resource').length !== 1 || params.getAll('id').length > 1) return null;
  const resource = params.get('resource');
  const id = params.get('id');
  if (resource !== 'pipelines' && resource !== 'leads' && resource !== 'conversations') return null;
  if (id !== null && !/^[a-zA-Z0-9_-]{1,200}$/.test(id)) return null;
  return { resource, ...(id === null ? {} : { id }) };
}

/** Test-mode fence for session-wrapped APIs only; not a production perimeter. */
export function operationQaApiPermitted(env:Env,hostname:string,method:string,path:string):boolean {
  if(env.CI!=='true'||env.CC02_OPERATION_QA_ENABLED!=='1'||env.VERCEL==='1'||env.VERCEL_ENV)return true;
  if(!operationQaAllowed(env,hostname)||method!=='GET')return false;
  return ['/api/pipelines','/api/leads','/api/inbox/conversations','/api/operation-access/qa/read','/api/operation-access/qa/metrics','/api/operation-access/qa/negotiation'].includes(path) ||
    /^\/api\/(?:pipelines|leads)\/[A-Za-z0-9_-]{1,200}$/.test(path);
}

/** Explicitly requested local API-only rehearsal; all SSR, callbacks and other routes denied. */
export function operationQaRequestPermitted(env:Env,hostname:string,method:string,path:string):boolean {
  if(env.CI!=='true'||env.CC02_OPERATION_QA_ENABLED!=='1'||env.VERCEL==='1'||env.VERCEL_ENV)return true;
  // Do not exempt auth, public webhooks, M2M, admin or Next server-rendered routes.
  // Fixtures must provision authenticated sessions out of band on the disposable runner.
  if(!operationQaAllowed(env,hostname))return false;
  // Exact paths only: a dynamic legacy route pattern can also match an unreviewed static route.
  return method==='GET' && ['/api/operation-access/qa/read','/api/operation-access/qa/metrics','/api/operation-access/qa/negotiation'].includes(path);
}
