'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
function buildNativeHost(){
  const source=path.join(__dirname,'host.cs'),exe=path.join(__dirname,'ZhiyingBubble.exe');
  if(fs.existsSync(exe)&&fs.statSync(exe).mtimeMs>=fs.statSync(source).mtimeMs)return exe;
  const windows=process.env.SystemRoot||'C:\\Windows';
  const ps=path.join(windows,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const assembly=execFileSync(ps,['-NoProfile','-NonInteractive','-Command','[System.Management.Automation.PowerShell].Assembly.Location'],{encoding:'utf8',windowsHide:true,timeout:15000}).trim();
  const csc=path.join(windows,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  execFileSync(csc,['/nologo','/target:winexe','/platform:x64','/reference:'+assembly,'/out:'+exe,source],{windowsHide:true,timeout:20000});return exe;
}
if(require.main===module)console.log(buildNativeHost());
module.exports={buildNativeHost};
