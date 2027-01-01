const { app, BrowserWindow, Menu, dialog, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createStore } = require('./store');

let mainWindow = null;
let store = null;
let pendingInitialFile = extractPdfArg(process.argv.slice(1));

function extractPdfArg(argv) {
  for (const arg of argv) {
    if (!arg || arg.startsWith('-') || arg === '.') continue;
    const candidate = path.resolve(arg);
    if (candidate.toLowerCase().endsWith('.pdf') && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

const allowSingleInstance = !process.argv.includes('--allow-multiple');
if (allowSingleInstance) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on('second-instance', (_event, commandLine) => {
      const pdfArg = extractPdfArg(commandLine.slice(1));
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
        if (pdfArg) {
          mainWindow.webContents.send('app:open-file', pdfArg);
        }
      } else if (pdfArg) {
        pendingInitialFile = pdfArg;
      }
    });
  }
}

function sendMenuAction(action) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:menu-action', action);
  }
}

function setFullScreenMode(flag) {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const target = Boolean(flag);
  mainWindow.setFullScreen(target);
  mainWindow.setAutoHideMenuBar(target);
  mainWindow.setMenuBarVisibility(!target);
  const actual = mainWindow.isFullScreen();
  buildAppMenu();
  if (!mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('window:fullscreen-changed', actual);
  }
  return actual;
}

function buildAppMenu() {
  const isFull = mainWindow ? mainWindow.isFullScreen() : false;
  const template = [
    {
      label: '&File',
      submenu: [
        {
          label: 'Open PDF...',
          accelerator: 'CmdOrCtrl+O',
          click: () => sendMenuAction('open-file'),
        },
        { type: 'separator' },
        {
          label: 'Exit',
          accelerator: 'Alt+F4',
          role: 'quit',
        },
      ],
    },
    {
      label: '&View',
      submenu: [
        {
          label: isFull ? 'Exit Full Screen (Edge-to-Edge)' : 'Full Screen (Edge-to-Edge)',
          accelerator: 'F11',
          registerAccelerator: false,
          click: () => setFullScreenMode(!mainWindow.isFullScreen()),
        },
        { type: 'separator' },
        {
          label: 'Fit Width',
          accelerator: 'CmdOrCtrl+0',
          click: () => sendMenuAction('fit-width'),
        },
        {
          label: 'Fit Page',
          accelerator: 'CmdOrCtrl+9',
          click: () => sendMenuAction('fit-page'),
        },
        {
          label: 'Zoom In',
          accelerator: 'CmdOrCtrl+=',
          click: () => sendMenuAction('zoom-in'),
        },
        {
          label: 'Zoom Out',
          accelerator: 'CmdOrCtrl+-',
          click: () => sendMenuAction('zoom-out'),
        },
        { type: 'separator' },
        {
          label: 'Auto-Trim White Margins',
          accelerator: 'M',
          registerAccelerator: false,
          click: () => sendMenuAction('toggle-trim'),
        },
        {
          label: 'Night Paper Invert',
          accelerator: 'CmdOrCtrl+I',
          click: () => sendMenuAction('toggle-night'),
        },
        {
          label: 'Rotate Clockwise',
          accelerator: 'R',
          registerAccelerator: false,
          click: () => sendMenuAction('rotate-cw'),
        },
        {
          label: 'Toggle Sidebar',
          accelerator: 'CmdOrCtrl+B',
          click: () => sendMenuAction('toggle-sidebar'),
        },
      ],
    },
    {
      label: '&Navigate',
      submenu: [
        {
          label: 'Find in Document...',
          accelerator: 'CmdOrCtrl+F',
          click: () => sendMenuAction('find'),
        },
        { type: 'separator' },
        {
          label: 'Previous Page',
          click: () => sendMenuAction('prev-page'),
        },
        {
          label: 'Next Page',
          click: () => sendMenuAction('next-page'),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const savedBounds = store.getWindowBounds();
  const iconPath = path.join(__dirname, '..', '..', 'assets', 'app-icon.png');

  mainWindow = new BrowserWindow({
    width: savedBounds.width || 1280,
    height: savedBounds.height || 840,
    x: Number.isFinite(savedBounds.x) ? savedBounds.x : undefined,
    y: Number.isFinite(savedBounds.y) ? savedBounds.y : undefined,
    minWidth: 680,
    minHeight: 480,
    title: 'EdgePDF Reader',
    backgroundColor: '#0e1116',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (savedBounds.isMaximized) {
    mainWindow.maximize();
  }

  buildAppMenu();

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (process.argv.includes('--start-fullscreen')) {
      setFullScreenMode(true);
    }
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      event.preventDefault();
      setFullScreenMode(!mainWindow.isFullScreen());
    }
  });

  const notifyFullScreen = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const isFull = mainWindow.isFullScreen();
    mainWindow.setAutoHideMenuBar(isFull);
    mainWindow.setMenuBarVisibility(!isFull);
    buildAppMenu();
    mainWindow.webContents.send('window:fullscreen-changed', isFull);
  };

  mainWindow.on('enter-full-screen', notifyFullScreen);
  mainWindow.on('leave-full-screen', notifyFullScreen);

  const persistBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFullScreen()) return;
    const isMaximized = mainWindow.isMaximized();
    const bounds = mainWindow.getNormalBounds();
    store.saveWindowBounds({ ...bounds, isMaximized });
  };
  mainWindow.on('resize', persistBounds);
  mainWindow.on('move', persistBounds);
  mainWindow.on('close', persistBounds);

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function registerIpcHandlers() {
  ipcMain.handle('pdf:open-dialog', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Open PDF Document',
      properties: ['openFile'],
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePaths.length) return null;
    const filePath = result.filePaths[0];
    return {
      filePath,
      name: path.basename(filePath),
    };
  });

  ipcMain.handle('pdf:read-bytes', async (_event, filePath) => {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw new Error('Invalid file path.');
    }
    const resolved = path.resolve(filePath);
    if (!resolved.toLowerCase().endsWith('.pdf')) {
      throw new Error('Only PDF files can be opened.');
    }
    const data = await fs.promises.readFile(resolved);
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  });

  ipcMain.handle('pdf:get-initial-file', () => {
    const target = pendingInitialFile;
    pendingInitialFile = null;
    return target;
  });

  ipcMain.handle('store:get-recent', () => store.getRecentFiles());
  ipcMain.handle('store:record-recent', (_e, entry) => store.recordRecentFile(entry));
  ipcMain.handle('store:update-page', (_e, { filePath, page, totalPages }) => {
    store.updateRecentFilePage(filePath, page, totalPages);
  });
  ipcMain.handle('store:remove-recent', (_e, filePath) => store.removeRecentFile(filePath));

  ipcMain.handle('store:get-prefs', () => store.getPreferences());
  ipcMain.handle('store:save-prefs', (_e, prefs) => store.savePreferences(prefs));

  ipcMain.handle('window:set-fullscreen', (_e, enabled) => setFullScreenMode(enabled));
  ipcMain.handle('window:toggle-fullscreen', () => setFullScreenMode(!mainWindow?.isFullScreen()));
  ipcMain.handle('window:get-fullscreen', () => Boolean(mainWindow?.isFullScreen()));

  ipcMain.handle('window:show-context-menu', (_e, opts = {}) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const isFull = Boolean(opts.isFullScreen);
    const hasDoc = Boolean(opts.hasDocument);
    const menu = Menu.buildFromTemplate([
      {
        label: isFull ? 'Exit Full Screen (Esc / F11)' : 'Full Screen — Edge-to-Edge Width (F11)',
        click: () => setFullScreenMode(!isFull),
      },
      { type: 'separator' },
      {
        label: 'Open PDF...',
        click: () => sendMenuAction('open-file'),
      },
      ...(hasDoc
        ? [
            { type: 'separator' },
            { label: 'Fit Width', click: () => sendMenuAction('fit-width') },
            { label: 'Fit Page', click: () => sendMenuAction('fit-page') },
            {
              label: 'Auto-Trim White Margins',
              type: 'checkbox',
              checked: Boolean(opts.trimMargins),
              click: () => sendMenuAction('toggle-trim'),
            },
            {
              label: 'Night Paper Mode',
              type: 'checkbox',
              checked: Boolean(opts.nightPaper),
              click: () => sendMenuAction('toggle-night'),
            },
            { label: 'Rotate Clockwise (R)', click: () => sendMenuAction('rotate-cw') },
            { type: 'separator' },
            { role: 'copy', enabled: Boolean(opts.hasSelection) },
          ]
        : []),
    ]);
    menu.popup({ window: mainWindow });
  });
}

app.whenReady().then(() => {
  store = createStore(path.join(app.getPath('userData'), 'edgepdf-state.json'));
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
