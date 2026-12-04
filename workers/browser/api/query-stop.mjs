import {Sandbox} from '@vercel/sandbox';
import {setTimeout as sleep} from 'node:timers/promises';
import {handleQueryStop} from '../query-pilot-http.mjs';
export function queryStopHandler(env=process.env,list=options=>Sandbox.list(options),get=options=>Sandbox.get(options),request=fetch){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
    const deny=()=>res.status(404).json({ok:false});
    try{
      if(req.method!=='POST'||req.url!=='/api/query-stop'||req.headers['content-type']!=='application/json')return deny();
      const result=await handleQueryStop({env,hostname:req.headers.host,peerToken:req.headers['x-flip-gojus-oidc'],body:req.body,list,get,sleep,request});
      return result?res.status(200).json(result):deny();
    }catch{return deny();}
  };
}
export default queryStopHandler();
