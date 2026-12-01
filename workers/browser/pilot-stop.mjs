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
