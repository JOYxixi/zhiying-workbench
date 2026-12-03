'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {NotificationModel,validateBaseUrl}=require('./model.cjs');
const {startVisibilityBridge}=require('./visibility-bridge.cjs');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function atomicJson(file,value){
  const tmp=file+'.'+process.pid+'.tmp';await fs.writeFile(tmp,JSON.stringify(value));
  for(let i=0;;i++){try{await fs.rename(tmp,file);return;}catch(e){if(!['EPERM','EACCES','EBUSY'].includes(e.code)||i===4)throw e;await wait(50);}}
}
async function readJson(file,fallback){try{return JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return fallback;if(e instanceof SyntaxError)return fallback;throw e;}}
async function poll(model,{base,stateDir}){
  let online=false;
  try{
    const response=await fetch(base+'/api/state',{signal:AbortSignal.timeout(7000),headers:{Accept:'application/json'}});
    if(!response.ok)throw Error('Workbench unavailable');
    let size=0;const parts=[];
    for await(const part of response.body){size+=part.length;if(size>64*1024*1024)throw Error('Workbench response too large');parts.push(part);}
    model.observe(JSON.parse(Buffer.concat(parts).toString('utf8')));online=true;
  }catch{} // Connection failures preserve the last good notifications and never submit/retry jobs.
  const ack=await readJson(path.join(stateDir,'acknowledge.json'),{});model.markRead(ack?.ids);
  await atomicJson(path.join(stateDir,'ledger.json'),model.serialize());
  await atomicJson(path.join(stateDir,'snapshot.json'),{...model.view(online),checkedAt:new Date().toISOString()});
  return online;
}
async function main(args=process.argv.slice(2)){
  const option=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
  const stateDir=option('--state-dir');if(!stateDir||!path.isAbsolute(stateDir))throw Error('An absolute state directory is required');
  const base=validateBaseUrl(option('--server'));await fs.mkdir(stateDir,{recursive:true});
  const saved=await readJson(path.join(stateDir,'ledger.json'),{}),model=new NotificationModel(saved,base);
  let queue=Promise.resolve(),online=false,bridge;
  const exclusive=fn=>{const result=queue.then(fn);queue=result.catch(()=>{});return result;};
  const persist=async()=>{await atomicJson(path.join(stateDir,'ledger.json'),model.serialize());await atomicJson(path.join(stateDir,'snapshot.json'),{...model.view(online),checkedAt:new Date().toISOString()});};
  if(!args.includes('--once'))try{bridge=await startVisibilityBridge({model,base,port:Number(option('--bridge-port')||(new URL(base).port==='8765'?18765:0)),persist,exclusive});}catch{process.stderr.write('Automatic page acknowledgement is unavailable; completion notifications remain enabled.\n');}
  const parent=Number(option('--parent-pid'));let stopped=false;
  process.on('SIGINT',()=>stopped=true);process.on('SIGTERM',()=>stopped=true);
  try{while(!stopped){if(parent){try{process.kill(parent,0);}catch{break;}}
    await exclusive(async()=>{online=await poll(model,{base,stateDir});});if(args.includes('--once'))break;
    for(let i=0;i<5&&!stopped;i++)await wait(1000);
  }}finally{if(bridge)await new Promise(resolve=>bridge.close(resolve));}
}
if(require.main===module)main().catch(()=>{process.stderr.write('Floating notification worker stopped; see local configuration.\n');process.exitCode=1;});
module.exports={poll,atomicJson};
