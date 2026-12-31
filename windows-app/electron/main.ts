import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  safeStorage,
  shell,
  Tray,
} from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentEvent, AppSettingsUpdate, RuntimeInfo } from '../shared/types';
import { BastillaAgentEngine } from './agentEngine';
import { createElectronSafeStorageAdapter, DesktopStorage } from './storage';

const GLOBAL_SHORTCUT = 'CommandOrControl+Shift+B';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let storage: DesktopStorage;
let engine: BastillaAgentEngine;

function getResourcePath(fileName: string): string {
  const candidates = [
    path.resolve(__dirname, '../../resources', fileName),
    path.resolve(process.resourcesPath || '', fileName),
    path.resolve(app.getAppPath(), 'resources', fileName),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function sendAgentEvent(event: AgentEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('bastilla:agentEvent', event);
  }
}

function showAndFocusWindow(): void {
  if (!mainWindow) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

function toggleWindowVisibility(): void {
  if (!mainWindow) {
    createMainWindow();
    return;
  }
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.hide();
  } else {
    showAndFocusWindow();
  }
}

function createMainWindow(): void {
  const iconPath = getResourcePath('icon.png');
  const win = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 880,
    minHeight: 600,
    title: 'Bastilla Mitek Desktop • SYSTEM 2810',
    backgroundColor: '#070d19',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  mainWindow = win;

  win.once('ready-to-show', () => {
    win.show();
  });

  win.on('close', (event) => {
    const settings = storage.readStoredSettings();
    if (!isQuitting && settings.minimizeToTray && tray) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    const indexHtml = path.resolve(__dirname, '../../dist-renderer/index.html');
    void win.loadFile(indexHtml);
  }
}

function createTray(): void {
  const trayIconPath = getResourcePath('tray-icon.png');
  if (!fs.existsSync(trayIconPath)) return;

  const img = nativeImage.createFromPath(trayIconPath);
  tray = new Tray(img);
  tray.setToolTip('Bastilla Mitek Desktop • SYSTEM 2810 (Ctrl+Shift+B)');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Pokaż / Ukryj Bastillę (Ctrl+Shift+B)',
      click: () => toggleWindowVisibility(),
    },
    {
      label: 'Nowa misja',
      click: () => {
        showAndFocusWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('bastilla:newMission');
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Wyjdź z Bastilla Mitek Desktop',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('click', () => showAndFocusWindow());
  tray.on('double-click', () => showAndFocusWindow());
}

function registerIpcHandlers(): void {
  ipcMain.handle('bastilla:getRuntimeInfo', (): RuntimeInfo => ({
    appVersion: app.getVersion(),
    platform: process.platform,
    hostname: os.hostname(),
    username: os.userInfo().username,
    homeDir: os.homedir(),
    shortcut: 'Ctrl+Shift+B',
  }));

  ipcMain.handle('bastilla:getSettings', () => storage.getPublicSettings());

  ipcMain.handle('bastilla:updateSettings', (_e, patch: AppSettingsUpdate) => {
    return storage.updateSettings(patch ?? {});
  });

  ipcMain.handle('bastilla:testConnection', () => engine.testConnection());

  ipcMain.handle('bastilla:listSessions', () => {
    const existing = storage.listSessions();
    if (existing.length === 0) {
      return [storage.createSession('Nowa misja')];
    }
    return existing;
  });

  ipcMain.handle('bastilla:createSession', (_e, title?: string) => {
    return storage.createSession(title);
  });

  ipcMain.handle('bastilla:deleteSession', (_e, sessionId: string) => {
    const remaining = storage.deleteSession(sessionId);
    if (remaining.length === 0) {
      return [storage.createSession('Nowa misja')];
    }
    return remaining;
  });

  ipcMain.handle('bastilla:exportSessionMarkdown', async (_e, sessionId: string) => {
    const session = storage.getSession(sessionId);
    if (!session) return { ok: false };
    const safeName = session.title.replace(/[^a-zA-Z0-9ąćęłńóśźżĄĆĘŁŃÓŚŹŻ _-]+/g, '').trim() || 'misja';
    const result = await dialog.showSaveDialog({
      title: 'Eksportuj rozmowę do Markdown',
      defaultPath: path.join(os.homedir(), `${safeName}.md`),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (result.canceled || !result.filePath) {
      return { ok: false, canceled: true };
    }
    const md = storage.formatSessionAsMarkdown(session);
    fs.writeFileSync(result.filePath, md, 'utf8');
    return { ok: true, filePath: result.filePath };
  });

  ipcMain.handle('bastilla:selectDirectory', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Wybierz domyślny katalog roboczy',
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('bastilla:sendMessage', (_e, payload: { sessionId: string; text: string }) => {
    return engine.runUserMessage(payload.sessionId, payload.text);
  });

  ipcMain.handle('bastilla:resolveApproval', (_e, payload: { approvalId: string; approved: boolean }) => {
    return { ok: engine.resolveApproval(payload.approvalId, payload.approved) };
  });

  ipcMain.handle('bastilla:abortRun', (_e, runId: string) => {
    return { ok: engine.abortRun(runId) };
  });
}

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showAndFocusWindow();
  });

  app.whenReady().then(() => {
    const userDataDir = path.join(app.getPath('userData'), 'bastilla-2810');
    const cryptoAdapter = createElectronSafeStorageAdapter(safeStorage);
    storage = new DesktopStorage(userDataDir, cryptoAdapter);
    engine = new BastillaAgentEngine({
      storage,
      emit: sendAgentEvent,
      hooks: {
        openExternal: (url) => shell.openExternal(url),
        openPath: (targetPath) => shell.openPath(targetPath),
        clipboardRead: () => clipboard.readText(),
        clipboardWrite: (text) => clipboard.writeText(text),
      },
    });

    registerIpcHandlers();
    createMainWindow();
    createTray();

    globalShortcut.register(GLOBAL_SHORTCUT, () => {
      toggleWindowVisibility();
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      } else {
        showAndFocusWindow();
      }
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !tray) {
      app.quit();
    }
  });
}
