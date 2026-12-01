import {Sandbox} from '@vercel/sandbox';
import {pilotStopConfig,validPilotStopClaim} from '../pilot-policy.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const prefix='flip-browser-pilot-';
const validName=name=>typeof name==='string'&&/^flip-browser-pilot-[a-f0-9]{32}$/.test(name);
const terminal=status=>status==='stopped'||status==='failed';

export async function stopPilotPass(list,get){
  const result=await list({namePrefix:prefix,sortBy:'name',limit:50});
  let scanned=0,stopped=0,failed=0;
  for await(const item of result){
    if(++scanned>100)throw Error('Scan limit');
    if(!validName(item.name))throw Error('Unexpected name');
    if(terminal(item.status))continue;
    try{
      const sandbox=await get({name:item.name,resume:false});
      if(terminal(sandbox.status))continue;
      await sandbox.stop();
      stopped++;
    }catch{failed++;}
  }
  return {stopped,failed};
}
export function emergencyStopHandler(list=options=>Sandbox.list(options),get=options=>Sandbox.get(options),env=process.env,sleep=delay){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    const reply=(status,data)=>res.status(status).json(data);
    const config=pilotStopConfig(env,undefined,true);
    if(req.method!=='POST'||!config||req.headers['content-type']!=='application/json'||!validPilotStopClaim(config,req.headers.authorization,req.body))return reply(404,{error:'not_found'});
    try{
      const first=await stopPilotPass(list,get);
      // Re-scan after the maximum claim lifetime. In-flight creation can still race;
      // hard timeout and independent infrastructure verification remain required.
      await sleep(22000);
      const second=await stopPilotPass(list,get);
      const failed=first.failed+second.failed;
      return reply(failed?502:200,{ok:failed===0,stopped:first.stopped+second.stopped,failed});
    }catch{return reply(502,{ok:false});}
  };
}
export default emergencyStopHandler();
