import {Sandbox} from '@vercel/sandbox';
import {handleQueryRun} from '../query-pilot-http.mjs';
export function queryRunHandler(env=process.env,createSandbox=options=>Sandbox.create(options),request=fetch){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
    const deny=()=>res.status(404).json({ok:false});
    try{
      if(req.method!=='POST'||req.url!=='/api/query-run'||req.headers['content-type']!=='application/json')return deny();
      const result=await handleQueryRun({env,hostname:req.headers.host,peerToken:req.headers['x-flip-gojus-oidc'],body:req.body,createSandbox,runtimeToken:typeof req.headers['x-vercel-oidc-token']==='string'?req.headers['x-vercel-oidc-token']:null,request});
      return result?res.status(200).json(result):deny();
    }catch{return deny();}
  };
}
export default queryRunHandler();
