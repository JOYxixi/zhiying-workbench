'use strict';
const ACTIVE = new Set(['queued', 'uploading', 'creating', 'submitted', 'processing', 'downloading']);
function validateBaseUrl(value = 'http://127.0.0.1:8765') {
  const u = new URL(value);
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname) || !u.port || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw Error('Only a local workbench URL is allowed');
  return u.origin;
}
const text = (value, length = 180) => String(value ?? '').slice(0, length);
class NotificationModel {
  constructor(saved = {}, base) {
    this.base = validateBaseUrl(base); this.initialized = saved?.version === 1 && saved.initialized === true;
    this.seen = new Set(Array.isArray(saved?.seen) ? saved.seen.filter(s => typeof s === 'string').slice(-20000) : []);
    this.notifications = Array.isArray(saved?.notifications) ? saved.notifications.filter(n => n && typeof n.key === 'string' && typeof n.jobId === 'string' && ['completed','failed'].includes(n.status)).slice(0,50).map(n => this.clean(n)) : [];
    this.activeCount = 0; this.activeProgress = null;
  }
  clean(n) {
    return { key: text(n.key,200), jobId: text(n.jobId,160), status:n.status, title:text(n.title), at:text(n.at,40), read:n.read === true,
      resultFile:n.status === 'completed' ? text(n.resultFile,500) : '', error:n.status === 'failed' ? text(n.error,300) : '' };
  }
  observe(snapshot, now = new Date().toISOString()) {
    if (!snapshot || !Array.isArray(snapshot.jobs)) throw Error('Invalid workbench snapshot');
    const jobs = snapshot.jobs.filter(j => j && typeof j.id === 'string' && j.id.length <= 160);
    const active = jobs.filter(j => ACTIVE.has(j.status)); this.activeCount = active.length;
    const progress = active.map(j => Number(j.progress)).filter(n => Number.isFinite(n) && n > 0 && n <= 100);
    this.activeProgress = progress.length ? Math.round(progress.reduce((a,b) => a+b,0) / progress.length) : null;
    const added=[];
    for (const j of jobs) {
      if (!(j.status === 'failed' || j.status === 'completed' && typeof j.resultFile === 'string' && j.resultFile)) continue;
      const key = j.id+':'+j.status; if (this.seen.has(key)) continue;this.seen.add(key);
      if (!this.initialized) continue;
      const title=[j.windowLabel ? '['+text(j.windowLabel,20)+']' : '',j.benchmarkName,j.sku ? '× '+j.sku : '',j.color].filter(Boolean).join(' ') || j.id;
      const item=this.clean({key,jobId:j.id,status:j.status,title,at:now,read:false,resultFile:j.resultFile,error:j.error});
      this.notifications.unshift(item);added.push(item);
    }
    this.notifications=this.notifications.slice(0,50);this.initialized=true;return added;
  }
  markRead(ids) {const retained=new Set(this.notifications.map(n=>n.key));const keys=new Set(Array.isArray(ids) ? ids.filter(s=>typeof s==='string'&&retained.has(s)) : []);for(const n of this.notifications)if(keys.has(n.key))n.read=true;}
  clearCompletedBefore(cutoff){const ids=this.notifications.filter(n=>n.status==='completed'&&!n.read&&Date.parse(n.at)<=cutoff).map(n=>n.key);this.markRead(ids);return ids.length;}
  serialize(){return {version:1,initialized:this.initialized,seen:[...this.seen].slice(-20000),notifications:this.notifications};}
  view(online=true){return {version:1,server:this.base,connection:online?'online':'offline',activeCount:this.activeCount,activeProgress:this.activeProgress,
    unreadCount:this.notifications.filter(n=>!n.read).length,notifications:this.notifications.map(n=>({...n,url:n.status==='completed'&&n.resultFile ? this.base+'/results/'+encodeURIComponent(n.resultFile) : this.base+'/'}))};}
}
module.exports={NotificationModel,validateBaseUrl};
