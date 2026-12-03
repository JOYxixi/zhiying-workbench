'use strict';
const http=require('node:http');
const {validateBaseUrl}=require('./model.cjs');
async function startVisibilityBridge({model,base,port=18765,persist,exclusive=fn=>fn()}){
  base=validateBaseUrl(base);const alternate=new URL(base);alternate.hostname=alternate.hostname==='localhost'?'127.0.0.1':'localhost';
  const origins=new Set([base,alternate.origin]);
  const server=http.createServer(async(req,res)=>{
    const origin=req.headers.origin;
    if(!origins.has(origin)||!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)){res.writeHead(403);res.end();return;}
    res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Cache-Control','no-store');
    if(req.url!=='/workbench-visible'){res.writeHead(404);res.end();return;}
    if(req.method==='OPTIONS'){res.setHeader('Access-Control-Allow-Methods','POST');res.setHeader('Access-Control-Allow-Headers','content-type');res.writeHead(204);res.end();return;}
    if(req.method!=='POST'){res.writeHead(405);res.end();return;}
    const receivedAt=Date.now();
    try{
      let text='';for await(const chunk of req){text+=chunk;if(Buffer.byteLength(text)>256){res.writeHead(413);res.end();return;}}
      const openedAt=JSON.parse(text||'{}').openedAt;
      if(!Number.isFinite(openedAt)||openedAt>receivedAt+1000||openedAt<receivedAt-30000){res.writeHead(400);res.end();return;}
      const cleared=await exclusive(async()=>{const count=model.clearCompletedBefore(Math.min(openedAt,receivedAt));await persist();return count;});
      if(!res.destroyed){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,cleared}));}
    }catch{if(!res.destroyed){res.writeHead(500);res.end();}}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  return server;
}
module.exports={startVisibilityBridge};
