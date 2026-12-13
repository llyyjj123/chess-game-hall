const { app, BrowserWindow, shell } = require('electron');
const path = require('path');

// 服务器地址 - 修改这里指向你的服务器
const SERVER_URL = 'http://47.116.23.114:8080';

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: '棋类游戏大厅',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  // 加载服务器网页
  win.loadURL(SERVER_URL);

  // 隐藏菜单栏
  win.setMenuBarVisibility(false);

  // 在浏览器中打开链接
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  app.quit();
});
