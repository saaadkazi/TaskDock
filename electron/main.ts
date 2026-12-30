import { app, BrowserWindow, Menu, nativeTheme } from 'electron';
import path from 'node:path';
import { registerAccountIpcHandlers } from './ipc/accountsIpc';
import { registerLaunchIpcHandlers } from './ipc/launchIpc';
import { registerWorkspaceIpcHandlers } from './ipc/workspacesIpc';
import { ConfigStore } from './storage/configStore';

let mainWindow: BrowserWindow | null = null;
const configStore = new ConfigStore();

function createMainWindow(): BrowserWindow {
  nativeTheme.themeSource = 'light';

  const win = new BrowserWindow({
    title: 'TaskDock',
    width: 1120,
    height: 740,
    minWidth: 840,
    minHeight: 560,
    backgroundColor: '#FFFFFF',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.once('ready-to-show', () => {
    if (process.env.TASKDOCK_SMOKE_TEST !== '1') {
      win.show();
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  }

  if (process.env.TASKDOCK_SMOKE_TEST === '1') {
    win.webContents.once('did-finish-load', async () => {
      try {
        const check = await win.webContents.executeJavaScript(`
          (() => {
            const root = document.getElementById('root');
            const bg = getComputedStyle(document.body).backgroundColor;
            return {
              title: document.title,
              hasRootContent: Boolean(root && root.innerText.trim().length > 0),
              bodyBg: bg,
              navCount: document.querySelectorAll('nav button').length
            };
          })()
        `);
        process.stdout.write(`SMOKE_TEST_RESULT=${JSON.stringify(check)}\n`);
        app.exit(check && check.hasRootContent ? 0 : 1);
      } catch (err) {
        process.stderr.write(`SMOKE_TEST_ERROR=${String(err)}\n`);
        app.exit(1);
      }
    });
  }

  win.on('closed', () => {
    mainWindow = null;
  });

  return win;
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
  });

  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    registerAccountIpcHandlers(configStore);
    registerWorkspaceIpcHandlers(configStore, () => mainWindow);
    registerLaunchIpcHandlers(configStore);
    mainWindow = createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
