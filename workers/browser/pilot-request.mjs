// An empty POST may be represented as a non-null, zero-byte stream by Next's
// Node adapter. Reject all payloads; do not rely on the stream's presence.
export async function emptyPilotPost(req,timeoutMs=1000){
  if(req.method!=='POST'||req.headers.has('transfer-encoding')||
    (req.headers.has('content-length')&&req.headers.get('content-length')!=='0')||req.bodyUsed)return false;
  if(req.body===null)return true;
  let reader,timer;
  try{
    reader=req.body.getReader();
    const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),timeoutMs);});
    for(let i=0;i<16;i++){
      const chunk=await Promise.race([reader.read(),deadline]);
      if(!chunk)return false;
      if(chunk.done)return true;
      if(!(chunk.value instanceof Uint8Array)||chunk.value.byteLength!==0)return false;
    }
    return false;
  }catch{return false;}
  finally{
    clearTimeout(timer);
    if(reader){void reader.cancel().catch(()=>undefined);try{reader.releaseLock();}catch{/* reject on failure above */}}
  }
}
