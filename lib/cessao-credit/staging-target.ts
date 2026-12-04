/** Dedicated Cessao homologation admission; no secrets in this file. */
type Env=Readonly<Record<string,string|undefined>>;
export const CESSAO_QA_TENANT_ID='77d013d1-d7f2-4ee8-b311-d6efed740002';
const HOST='ep-green-glitter-bct9khsa.c-16.us-east-1.aws.neon.tech';
const POOL_HOST=HOST.replace('.c-16.','-pooler.c-16.');
const projectUrl=/^flipform-cessao-staging-[a-z0-9]+-agenciarhodes-2076s-projects\.vercel\.app$/;
export function dedicatedCessaoProject(env:Env):boolean{
  return projectUrl.test(env.VERCEL_URL||'');
}
export function dedicatedCessaoDeployment(env:Env):boolean{
  return dedicatedCessaoProject(env)&&env.VERCEL==='1'&&env.VERCEL_ENV==='production'&&
    env.CESSAO_DEDICATED_STAGING==='1';
}
function matchesDatabase(value:string|undefined,host:string):boolean{
  try{
    const u=new URL(value||'');
    return ['postgresql:','postgres:'].includes(u.protocol)&&u.hostname===host&&
      (u.port===''||u.port==='5432')&&u.pathname==='/flipform_staging'&&!!u.username&&!!u.password&&!u.hash&&
      u.searchParams.getAll('sslmode').length===1&&u.searchParams.get('sslmode')==='require'&&
      [...u.searchParams.keys()].every(k=>['sslmode','channel_binding','schema'].includes(k))&&
      u.searchParams.getAll('channel_binding').length<=1&&(!u.searchParams.has('channel_binding')||u.searchParams.get('channel_binding')==='require')&&
      u.searchParams.getAll('schema').length<=1&&(!u.searchParams.has('schema')||u.searchParams.get('schema')==='public');
  }catch{return false;}
}
export function dedicatedCessaoDatabaseAllowed(env:Env):boolean{
  return matchesDatabase(env.DATABASE_URL,POOL_HOST)&&matchesDatabase(env.DIRECT_URL,HOST);
}
/** Ordinary deployments unaffected unless the dedicated opt-in was mistakenly set.
 * On the dedicated deployment fail closed before covered HTTP routing.
 */
export function dedicatedCessaoHttpAllowed(env:Env):boolean{
  if(!dedicatedCessaoProject(env)&&env.CESSAO_DEDICATED_STAGING!=='1')return true;
  return dedicatedCessaoDeployment(env)&&dedicatedCessaoDatabaseAllowed(env);
}
