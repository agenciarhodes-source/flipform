import {queryProbeWorker} from '../query-oidc-probe.mjs';
// No login, credential, browser or sandbox operations.
export function queryOidcProbeHandler(env=process.env,request=fetch){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    const deny=()=>res.status(404).json({ok:false});
    try{
      if(req.method!=='POST'||req.url!=='/api/query-oidc-probe'||req.headers['content-type']!=='application/json')return deny();
      if(typeof req.headers.host!=='string'||typeof req.headers['x-flip-gojus-oidc']!=='string'||typeof req.headers['x-vercel-oidc-token']!=='string')return deny();
      const result=await queryProbeWorker({env,hostname:req.headers.host,peerToken:req.headers['x-flip-gojus-oidc'],runtimeToken:req.headers['x-vercel-oidc-token'],packet:req.body,request});
      return result?res.status(200).json(result):deny();
    }catch{return deny();}
  };
}
export default queryOidcProbeHandler();
