import 'server-only';
import {Resolver} from 'node:dns/promises';
import {request} from 'node:https';
import {checkServerIdentity} from 'node:tls';
import {randomUUID} from 'node:crypto';
import {publicIPv4} from '@/lib/universal-connectors/sandbox-policy';
import {validPartnerKey} from './partner-read-client';
import {probeAllowed,probeResult,type ProbeResult} from './probe-policy';

const HOST='financas.junqueiraadv.online';
// Intentionally no generic transport, no cases endpoint, no redirects or body persistence.
// A 200 is an HTTP credential probe, not proof of scopes or schema compliance.
export async function probePartnerMe(tenantId:string,key:string):Promise<ProbeResult>{
  if(!probeAllowed(process.env,tenantId)||!validPartnerKey(key))return 'unavailable';
  try{
    const dns=new Resolver({timeout:2000,tries:1});
    const ips=await dns.resolve4(HOST);
    if(!ips.length||ips.length>16||!ips.every(publicIPv4)||!probeAllowed(process.env,tenantId))return 'unavailable';
    return await new Promise<ProbeResult>(resolve=>{
      const req=request({hostname:ips[0],port:443,servername:HOST,method:'GET',path:'/api/cessao/v1/me',
        agent:false,rejectUnauthorized:true,checkServerIdentity:(_hostname,cert)=>checkServerIdentity(HOST,cert),
        headers:{Host:HOST,'X-API-Key':key,'X-Request-Id':randomUUID(),Accept:'application/json','User-Agent':'FlipForm-Cessao/1.0'}},res=>{
        clearTimeout(timer);
        const code=res.statusCode??0;
        const contentType=res.headers['content-type']||'';
        res.destroy();
        resolve(code===200&&!/^application\/json(?:\s*;|$)/i.test(contentType)?'unavailable':probeResult(code));
      });
      const timer=setTimeout(()=>{req.destroy();resolve('unavailable');},5000);
      req.once('error',()=>{clearTimeout(timer);resolve('unavailable');});
      req.end();
    });
  }catch{return 'unavailable';}
}
