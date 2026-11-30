import {Sandbox} from '@vercel/sandbox';
import {pilotConfig,validPilotClaim,PILOT_TIMEOUT_MS} from '../pilot-policy.mjs';
import {acceptedResult} from '../qa-policy.mjs';

// The pilot bridge intentionally accepts no login URL, tenant data, credentials or arbitrary command.
export function pilotHandler(createSandbox=options=>Sandbox.create(options),env=process.env){
  return async function handler(req,res){
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    const reply=(status,value)=>res.status(status).json(value);
    const config=pilotConfig(env);
    if(req.method!=='POST'||!config||req.headers['content-type']!=='application/json'||!validPilotClaim(config,req.headers.authorization,req.body))return reply(404,{error:'not_found'});
    let sandbox,result,stopped=false;
    try{
      sandbox=await createSandbox({name:'flip-browser-pilot-'+req.body.runId,source:{type:'snapshot',snapshotId:config.snapshot},region:'gru1',resources:{vcpus:1},timeout:PILOT_TIMEOUT_MS,persistent:false,ports:[],networkPolicy:'deny-all'});
      // No resume/getOrCreate, network expansion, credential injection or customer-facing actions.
      const cmd=await sandbox.runCommand({cmd:'node',args:['synthetic-smoke.mjs','--isolated-fixture'],cwd:'/tmp/flip-browser-qa'});
      if(cmd.exitCode!==0)throw Error('fixture');
      const raw=await cmd.stdout();
      if(typeof raw!=='string'||raw.length>2048)throw Error('output');
      const parsed=JSON.parse(raw);
      if(!acceptedResult(parsed))throw Error('result');
      result={ok:true,synthetic:true,login:true,landing:true,externalRequestBlocked:true,chromiumSandbox:true,sessionClosed:true,elapsedMs:parsed.elapsedMs};
    }catch{/* never return raw errors */}
    finally{if(sandbox){try{await sandbox.stop();stopped=true;}catch{/* fail closed */}}}
    return result&&stopped?reply(200,{...result,vmStopped:true}):reply(502,{ok:false,vmStopped:stopped});
  };
}
export default pilotHandler();
