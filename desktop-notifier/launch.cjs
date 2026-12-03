'use strict';
const {spawn}=require('node:child_process');
const {buildNativeHost}=require('./build.cjs');
function launchBubble({showPanel=false}={}){
  if(process.platform!=='win32')return false;
  try{
    // This is a GUI executable: hiding its startup window can hide the bubble itself.
    const exe=buildNativeHost();const child=spawn(exe,showPanel?[]:['--quiet'],{windowsHide:false,detached:true,stdio:'ignore'});
    child.on('error',()=>{});child.unref();return true;
  }catch{console.error('悬浮球未能启动，请使用“启动视频通知悬浮球.cmd”重试。');return false;}
}
if(require.main===module)launchBubble({showPanel:true});
module.exports={launchBubble};
