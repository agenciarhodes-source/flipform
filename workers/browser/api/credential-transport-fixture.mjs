import {transportConfig,transportBearer,validTransportPacket,makeConsumeClaim,verifyTransportFixture,makeTransportReceipt,TRANSPORT_CONSUME_PATH} from '../transport-fixture-policy.mjs';

export function transportFixtureHandler(env=process.env,request=fetch){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    const config=transportConfig(env,undefined,true);
    const deny=()=>res.status(404).json({ok:false});
    const p=req.body;
    try{
      if(req.method!=='POST'||req.headers['content-type']!=='application/json'||!transportBearer(config,req.headers.authorization)||!validTransportPacket(config,p))return deny();
      const oidc=req.headers['x-vercel-oidc-token'];
      if(typeof oidc!=='string'||oidc.length>8192||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(oidc))return deny();
      // Only the signed, validated immutable staging issuer is reachable; no external GoJus call.
      const response=await request('https://'+p.issuer+TRANSPORT_CONSUME_PATH,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+config.token,'x-vercel-trusted-oidc-idp-token':oidc},body:JSON.stringify(makeConsumeClaim(config,p)),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
      if(response.status!==204){await response.body?.cancel().catch(()=>undefined);return deny();}
      // Never decrypt before the distributed single-use guard succeeds.
      if(!verifyTransportFixture(config,p))return deny();
      return res.status(200).json(makeTransportReceipt(config,p));
    }catch{return deny();}
  };
}
export default transportFixtureHandler();
