import assert from 'node:assert/strict';
import { isDisposableOperationDb } from '../lib/operation-access/qa-read-policy';
import type { JwtSessionPayload } from '../lib/jwt';

export const HTTP_QA = process.env.CESSAO_HTTP_QA_TEST === '1';
const BASE='http://127.0.0.1:3017';
export async function httpQa(actor:JwtSessionPayload|null,path:string,expected:number,method='GET'){
  if(!HTTP_QA||process.env.CI!=='true'||process.env.CC02_OPERATION_QA_ENABLED!=='1'||
    process.env.VERCEL==='1'||process.env.VERCEL_ENV||
    !isDisposableOperationDb(process.env.DATABASE_URL)||!isDisposableOperationDb(process.env.DIRECT_URL))
    throw Error('Local HTTP QA only');
  if(!path.startsWith('/')||path.startsWith('//'))throw Error('Invalid QA path');
  const {signSessionToken}=await import('../lib/jwt');
  const response=await fetch(BASE+path,{method,redirect:'manual',cache:'no-store',
    headers:actor?{Cookie:'flipform_token='+signSessionToken(actor)}:{},
    signal:AbortSignal.timeout(10000)});
  assert.equal(response.status,expected,method+' '+path.split('?')[0]);
  return response.json();
}
