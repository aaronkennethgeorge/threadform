const { app, BrowserWindow, Menu, shell, session } = require("electron");
const path = require("node:path");

const APP_NAME = "THREADFORM";
const PRODUCTION_URL = "https://threadform-csyrcz.freebuff.site/studio/collab";
const APP_URL = process.env.THREADFORM_APP_URL || PRODUCTION_URL;
const ALLOWED_ORIGINS = new Set(
  ["https://threadform-csyrcz.freebuff.site", "https://threadform-csyrcz-preview.freebuff.site"].filter(Boolean),
);

function isAllowedUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && ALLOWED_ORIGINS.has(url.origin);
  } catch {
    return false;
  }
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1480,
    height: 960,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: "#09090c",
    title: APP_NAME,
    icon: path.join(__dirname, "..", "build", "icon.png"),
    show: false,
    autoHideMenuBar: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  window.once("ready-to-show", () => window.show());

  // Keep the desktop window on THREADFORM's HTTPS site. Any other link opens
  // in the user's normal browser, never inside the privileged app shell.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedUrl(url)) {
      return { action: "allow", overrideBrowserWindowOptions: { backgroundColor: "#09090c" } };
    }
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedUrl(url)) {
      event.preventDefault();
      if (url.startsWith("https://")) void shell.openExternal(url);
    }
  });

  window.webContents.on("will-attach-webview", (event) => event.preventDefault());

  window.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  window.webContents.session.setPermissionCheckHandler(() => false);

  window.webContents.on("certificate-error", (event, _url, _error, _certificate, callback) => {
    event.preventDefault();
    callback(false);
  });

  window.webContents.on("render-process-gone", (_event, details) => {
    console.error("Renderer stopped:", details.reason);
  });

  void window.loadURL(APP_URL);
  return window;
}

function createMenu() {
  const template = [
    {
      label: APP_NAME,
      submenu: [
        { label: "Reload studio", accelerator: "CmdOrCtrl+R", click: () => BrowserWindow.getFocusedWindow()?.webContents.reload() },
        { label: "Back", accelerator: "Alt+Left", click: () => BrowserWindow.getFocusedWindow()?.webContents.goBack() },
        { label: "Forward", accelerator: "Alt+Right", click: () => BrowserWindow.getFocusedWindow()?.webContents.goForward() },
        { type: "separator" },
        {
          label: "Open THREADFORM in browser",
          click: () => void shell.openExternal("https://threadform-csyrcz.freebuff.site/studio/collab"),
        },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Help",
      submenu: [
        { label: "THREADFORM gallery", click: () => void shell.openExternal("https://threadform-csyrcz.freebuff.site/gallery") },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    createMenu();
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("web-contents-created", (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("https://")) void shell.openExternal(url);
      return { action: "deny" };
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
