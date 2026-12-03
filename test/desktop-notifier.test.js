'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { NotificationModel, validateBaseUrl } = require('../desktop-notifier/model.cjs');
const { poll } = require('../desktop-notifier/watch.cjs');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const job = (id, status, extras = {}) => ({ id, status, benchmarkName: '测试视频', sku: '1829', color: '灰色', ...extras });

test('first activation silently baselines old terminal history but tracks running jobs', () => {
  const m = new NotificationModel();
  m.observe({ jobs: [job('old', 'completed', { resultFile: 'old.mp4' }), job('bad', 'failed'), job('new', 'processing', { progress: 42, progressKnown: true })] });
  assert.equal(m.view().unreadCount, 0); assert.equal(m.view().activeCount, 1); assert.equal(m.view().activeProgress, 42);
  m.observe({ jobs: [job('new', 'completed', { resultFile: 'new.mp4' })] });
  assert.equal(m.view().unreadCount, 1); assert.equal(m.view().notifications[0].status, 'completed');
});
test('completion needs a saved video and repeated polls never duplicate it', () => {
  const m = new NotificationModel();m.observe({ jobs: [] });
  m.observe({ jobs: [job('a', 'completed')] });assert.equal(m.view().unreadCount, 0);
  m.observe({ jobs: [job('a', 'completed', { resultFile: 'a.mp4' })] });
  m.observe({ jobs: [job('a', 'completed', { resultFile: 'a.mp4' })] });assert.equal(m.view().notifications.length, 1);
});
test('read state and deduplication survive restarting, with catch-up for a formerly running task', () => {
  const m = new NotificationModel();m.observe({ jobs: [job('b', 'processing')] });
  m.observe({ jobs: [job('a', 'completed', { resultFile: 'a.mp4' }), job('b', 'processing')] });m.markRead(['a:completed']);
  const restored = new NotificationModel(JSON.parse(JSON.stringify(m.serialize())));
  restored.observe({ jobs: [job('a', 'completed', { resultFile: 'a.mp4' }), job('b', 'completed', { resultFile: 'b.mp4' })] });
  assert.equal(restored.view().unreadCount, 1);assert.equal(restored.view().notifications.length, 2);assert.equal(restored.view().notifications.find(n => n.jobId === 'a').read, true);
});
test('offline connection preserves unread events; malformed snapshots do not erase state', () => {
  const m = new NotificationModel();m.observe({ jobs: [] });m.observe({ jobs: [job('a', 'failed', { error: '失败信息' })] });
  assert.throws(() => m.observe({ jobs: null }));
  assert.equal(m.view(false).connection, 'offline');assert.equal(m.view(false).unreadCount, 1);assert.equal(m.view().notifications[0].status, 'failed');
});
test('more than 100 earlier acknowledgements cannot prevent a newer item from staying read',()=>{
  const m=new NotificationModel();m.observe({jobs:[]});m.observe({jobs:[job('current','failed')]});
  m.markRead([...Array.from({length:150},(_,i)=>'old-'+i+':completed'),'current:failed']);
  assert.equal(new NotificationModel(m.serialize()).view().unreadCount,0);
});
test('titles stay plain text and video URLs are encoded local paths', () => {
  const m = new NotificationModel();m.observe({ jobs: [] });m.observe({ jobs: [job('a', 'completed', { benchmarkName: '<Run>do not execute</Run>', resultFile: '片 段&#.mp4' })] });
  const item=m.view().notifications[0];assert(item.title.includes('<Run>'));assert.equal(item.url, 'http://127.0.0.1:8765/results/'+encodeURIComponent('片 段&#.mp4'));
  assert.equal(validateBaseUrl('http://127.0.0.1:8765/'), 'http://127.0.0.1:8765');
  for(const url of ['https://example.com','http://127.0.0.1:8765@evil.test','file:///x','http://localhost:8765/path'])assert.throws(() => validateBaseUrl(url));
});
test('worker uses only read-only requests, writes a compact snapshot, acknowledges and recovers offline', async t => {
  const stateDir=await fs.mkdtemp(path.join(os.tmpdir(),'zhiying-bubble-'));
  t.after(()=>fs.rm(stateDir,{recursive:true,force:true}));
  let snapshot={jobs:[job('a','processing')],privateFixtureData:'must not be persisted'};
  const requests=[];
  const server=http.createServer((req,res)=>{requests.push(req.method+' '+req.url);res.setHeader('Content-Type','application/json');res.end(JSON.stringify(snapshot));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port,model=new NotificationModel({},base);
  assert.equal(await poll(model,{base,stateDir}),true);
  snapshot.jobs=[job('a','completed',{resultFile:'a.mp4'})];await poll(model,{base,stateDir});
  assert.equal(JSON.parse(await fs.readFile(path.join(stateDir,'snapshot.json'),'utf8')).unreadCount,1);
  await fs.writeFile(path.join(stateDir,'acknowledge.json'),JSON.stringify({ids:['a:completed']}));await poll(model,{base,stateDir});
  const compact=await fs.readFile(path.join(stateDir,'snapshot.json'),'utf8');assert(!compact.includes('privateFixtureData'));assert.equal(JSON.parse(compact).unreadCount,0);
  await new Promise(resolve=>server.close(resolve));assert.equal(await poll(model,{base,stateDir}),false);
  assert.equal(model.view(false).notifications.length,1);
  assert.deepEqual(requests,['GET /api/state','GET /api/state','GET /api/state']);
});
test('Windows native GUI host builds and loads the actual WPF controls', {skip:process.platform!=='win32'}, async t=>{
  const stateDir=await fs.mkdtemp(path.join(os.tmpdir(),'zhiying-native-ui-'));
  t.after(()=>fs.rm(stateDir,{recursive:true,force:true}));
  const exe=require('../desktop-notifier/build.cjs').buildNativeHost();
  assert.doesNotThrow(()=>execFileSync(exe,['--smoke-test','--state-dir',stateDir],{windowsHide:true,timeout:15000}));
});
