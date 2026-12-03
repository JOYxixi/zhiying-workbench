'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {NotificationModel}=require('../desktop-notifier/model.cjs');
const {startVisibilityBridge}=require('../desktop-notifier/visibility-bridge.cjs');
const {reportWorkbenchVisibility}=require('../public/history-data.js');
test('opening the page clears completed alerts only; running progress and failures remain',()=>{
 const m=new NotificationModel();m.observe({jobs:[]});
 m.observe({jobs:[{id:'done',status:'completed',resultFile:'a.mp4'},{id:'run',status:'processing',progress:46},{id:'bad',status:'failed'}]},'2026-11-29T09:00:00Z');
 assert.equal(m.clearCompletedBefore(Date.parse('2026-11-29T09:00:01Z')),1);
 assert.equal(m.view().activeCount,1);assert.equal(m.view().activeProgress,46);assert.equal(m.view().unreadCount,1);assert.equal(m.view().notifications.find(n=>n.jobId==='bad').read,false);
 m.observe({jobs:[{id:'new',status:'completed',resultFile:'b.mp4'}]},'2026-11-29T09:00:02Z');
 m.clearCompletedBefore(Date.parse('2026-11-29T09:00:01Z'));
 assert.equal(m.view().notifications.find(n=>n.jobId==='new').read,false);
});
test('visibility bridge accepts only loopback workbench-origin POST and preserves newly completed records',async t=>{
 const m=new NotificationModel();m.observe({jobs:[]});const now=Date.now();
 m.observe({jobs:[{id:'done',status:'completed',resultFile:'a.mp4'}]},new Date(now-1000).toISOString());
 let saved=0;const server=await startVisibilityBridge({model:m,base:'http://127.0.0.1:8765',port:0,persist:async()=>saved++});t.after(()=>server.close());
 const url='http://127.0.0.1:'+server.address().port+'/workbench-visible';
 assert.equal((await fetch(url,{method:'POST',headers:{Origin:'https://evil.test'},body:'{}'})).status,403);
 assert.equal(m.view().unreadCount,1);
 const res=await fetch(url,{method:'POST',headers:{Origin:'http://127.0.0.1:8765'},body:JSON.stringify({openedAt:now})});assert.equal(res.status,200);assert.equal((await res.json()).cleared,1);assert.equal(saved,1);assert.equal(m.view().unreadCount,0);
 assert.equal((await fetch(url,{headers:{Origin:'http://127.0.0.1:8765'}})).status,405);
});
test('page reports foreground entry, not background tabs or each task update',async()=>{
 const listeners=new Map(),sent=[];let time=1000,visible=true,focused=true;
 const target={addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)};
 const doc={...target,get visibilityState(){return visible?'visible':'hidden'},hasFocus:()=>focused};
 const win={...target,setTimeout,fetch:async(url,options)=>{sent.push({url,options});return {ok:true}}};
 const reporter=reportWorkbenchVisibility({window:win,document:doc,now:()=>time});await Promise.resolve();assert.equal(sent.length,1);
 visible=false;time+=1000;listeners.get('visibilitychange')();assert.equal(sent.length,1);
 visible=true;focused=false;listeners.get('visibilitychange')();assert.equal(sent.length,1);
 focused=true;listeners.get('focus')();assert.equal(sent.length,2);
 listeners.get('focus')();assert.equal(sent.length,2);
 assert.equal(sent[1].options.method,'POST');assert.equal(JSON.parse(sent[1].options.body).openedAt,2000);
 reporter.dispose();assert.equal(listeners.size,0);
});
