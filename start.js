'use strict';
const { execFile } = require('node:child_process');
const { createApp, getLanAddresses } = require('./server');
const port = 8765;
const url = `http://127.0.0.1:${port}/`;
const { launchBubble } = require('./desktop-notifier/launch.cjs');
function openBrowser() {
  execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true }, error => {
    if (error) console.log(`请在浏览器打开：${url}`);
  });
}
const server = createApp();
server.once('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.log(`本地工作台已经运行：${url}`);
    openBrowser();
    launchBubble();
    return;
  }
  console.error(error);
  process.exitCode = 1;
});
server.listen(port, '0.0.0.0', () => {
  console.log(`织影本地工作台已启动：${url}`);
  for (const address of getLanAddresses()) console.log(`局域网访问：http://${address}:${port}/`);
  console.log('关闭此窗口即可停止服务；资料会保存在 data 文件夹。');
  openBrowser();
  launchBubble();
});
