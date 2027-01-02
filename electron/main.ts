import { app, BrowserWindow, ipcMain, Menu, nativeTheme, shell } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LAUNCH_IPC_CHANNELS, type ShortcutLaunchEvent } from '../shared/launchApi';
import { registerAccountIpcHandlers } from './ipc/accountsIpc';
import { registerCompanionIpcHandlers } from './ipc/companionIpc';
import { registerLaunchIpcHandlers } from './ipc/launchIpc';
import { registerVoiceIpcHandlers } from './ipc/voiceIpc';
import { registerWorkspaceIpcHandlers } from './ipc/workspacesIpc';
import { createDefaultProcessRunner } from './launchers/processSpawn';
import { launchWorkspace } from './launchers/workspaceOrchestrator';
import { parseWorkspaceLaunchArg } from './shortcuts/workspaceShortcut';
import { ConfigStore } from './storage/configStore';
import { createLaunchVoiceCoordinator } from './voice/launchVoiceCoordinator';
import { createLocalVoiceService } from './voice/localVoiceService';

const APP_USER_MODEL_ID = 'com.taskdock.desktop';

let mainWindow: BrowserWindow | null = null;
const configStore = new ConfigStore();
const localVoiceService = createLocalVoiceService();
const voiceCoordinator = createLaunchVoiceCoordinator({ voiceService: localVoiceService });
let pendingShortcutEvent: ShortcutLaunchEvent | null = null;
const activeShortcutWorkspaceIds = new Set<string>();

function focusMainWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible() && process.env.TASKDOCK_SMOKE_TEST !== '1') {
    mainWindow.show();
  }
  mainWindow.focus();
}

async function triggerWorkspaceShortcutLaunch(workspaceId: string): Promise<void> {
  focusMainWindow();

  // Debounce rapid duplicate activations on the same workspace shortcut
  if (activeShortcutWorkspaceIds.has(workspaceId)) {
    return;
  }
  activeShortcutWorkspaceIds.add(workspaceId);

  try {
    const runner = createDefaultProcessRunner((targetPath) => shell.openPath(targetPath));
    const result = await launchWorkspace(
      { workspaceId, mode: 'all' },
      configStore,
      {
        localDeps: { runner },
        chromeDeps: { runner },
        wordDeps: { runner },
        voiceCoordinator
      }
    );

    const event: ShortcutLaunchEvent = {
      eventId: crypto.randomUUID(),
      workspaceId,
      result
    };

    pendingShortcutEvent = event;
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
      mainWindow.webContents.send(LAUNCH_IPC_CHANNELS.shortcutLaunchEvent, event);
    }
  } finally {
    activeShortcutWorkspaceIds.delete(workspaceId);
  }
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath, 'icon.ico'),
    path.join(app.getAppPath(), 'build', 'icon.ico'),
    path.join(__dirname, '..', '..', 'build', 'icon.ico')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function createMainWindow(): BrowserWindow {
  nativeTheme.themeSource = 'light';
  const iconPath = resolveAppIconPath();

  const win = new BrowserWindow({
    title: 'TaskDock',
    width: 1120,
    height: 740,
    minWidth: 840,
    minHeight: 560,
    backgroundColor: '#FFFFFF',
    ...(iconPath ? { icon: iconPath } : {}),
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
  const allowedOrigin = devServerUrl ? new URL(devServerUrl).origin : null;

  // Prevent accidental external navigation or popup windows (e.g., dragging a URL/file onto the app)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (allowedOrigin && targetUrl.startsWith(allowedOrigin)) {
      return;
    }
    if (!allowedOrigin && targetUrl.startsWith('file://')) {
      return;
    }
    event.preventDefault();
  });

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

const initialShortcutWorkspaceId = parseWorkspaceLaunchArg(process.argv);

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    focusMainWindow();
    const workspaceId = parseWorkspaceLaunchArg(commandLine);
    if (workspaceId) {
      void triggerWorkspaceShortcutLaunch(workspaceId);
    }
  });

  void app.whenReady().then(() => {
    if (process.platform === 'win32') {
      app.setAppUserModelId(APP_USER_MODEL_ID);
    }
    Menu.setApplicationMenu(null);
    registerAccountIpcHandlers(configStore);
    registerWorkspaceIpcHandlers(configStore, () => mainWindow);
    registerLaunchIpcHandlers(configStore, voiceCoordinator);
    registerCompanionIpcHandlers();
    registerVoiceIpcHandlers(configStore, localVoiceService);
    app.on('before-quit', () => {
      voiceCoordinator.cancelActive();
      localVoiceService.dispose();
    });
    process.once('exit', () => {
      localVoiceService.dispose();
    });
    ipcMain.handle(LAUNCH_IPC_CHANNELS.consumePendingShortcutLaunch, () => {
      const next = pendingShortcutEvent;
      pendingShortcutEvent = null;
      return next;
    });
    mainWindow = createMainWindow();

    if (initialShortcutWorkspaceId) {
      // Launch immediately after Electron is ready without waiting for renderer did-finish-load;
      // pendingShortcutEvent preserves Launch Results until the UI finishes mounting.
      void triggerWorkspaceShortcutLaunch(initialShortcutWorkspaceId);
    } else if (process.env.TASKDOCK_SMOKE_TEST !== '1') {
      // Pre-warm the single local OneCore speech worker off the UI thread so the first click is fast.
      void localVoiceService.warmup();
    }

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
