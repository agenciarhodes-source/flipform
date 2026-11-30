import {Sandbox} from '@vercel/sandbox';
import {qaConfig,authorized,acceptedResult} from '../qa-policy.mjs';
export default async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  const reply=(status,value)=>res.status(status).json(value);
  const config=qaConfig(process.env);
  // Vercel deployment protection and Trusted Sources must be enabled independently.
  if(req.method!=='POST'||!config||req.headers['content-type']!=='application/json'||!authorized(config,req.headers.authorization,req.body))return reply(404,{error:'not_found'});
  let sandbox;let result;let stopped=false;let step='create';
  try{
    // Atomic named creation is the replay barrier. Never getOrCreate/resume or delete the name while a ticket can be valid.
    sandbox=await Sandbox.create({name:'flip-browser-qa-'+req.body.runId,source:{type:'snapshot',snapshotId:config.snapshot},region:'gru1',resources:{vcpus:1},timeout:60000,persistent:false,ports:[],networkPolicy:'deny-all'});
    step='fixture';
    const cmd=await sandbox.runCommand({cmd:'node',args:['synthetic-smoke.mjs','--isolated-fixture'],cwd:'/tmp/flip-browser-qa'});
    if(cmd.exitCode!==0)throw Error('fixture');
    const raw=await cmd.stdout();
    if(raw.length>2048)throw Error('output');
    const parsed=JSON.parse(raw);
    if(!acceptedResult(parsed))throw Error('result');
    result={ok:true,synthetic:true,login:true,landing:true,externalRequestBlocked:true,chromiumSandbox:true,sessionClosed:true,elapsedMs:parsed.elapsedMs};
  }catch{/* no raw exceptions or credentials in response */}
  finally{if(sandbox){try{await sandbox.stop();stopped=true;}catch{step='stop';}}}
  return result&&stopped?reply(200,{...result,vmStopped:true}):reply(502,{ok:false,step,vmStopped:stopped});
}
