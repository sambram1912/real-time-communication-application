const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, session, desktopCapturer, shell, dialog } = require('electron');

const IS_PACKAGED = app.isPackaged;
const ROOT_DIR = IS_PACKAGED ? process.resourcesPath : path.resolve(__dirname, '..');
const SERVER_DIR = path.join(ROOT_DIR, 'server');
const CLIENT_DIST_DIR = path.join(ROOT_DIR, 'client', 'dist');
const ICON_ICO = path.join(__dirname, 'assets', 'app-icon.ico');
const ICON_PNG = path.join(__dirname, 'assets', 'app-icon.png');

const API_HOST = '127.0.0.1';
const API_PORT = 4000;
let frontendPort = 5173;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

let mainWindow = null;
let managedServerProcess = null;
let staticServer = null;

function resolveIconPath() {
  if (process.platform === 'win32' && fs.existsSync(ICON_ICO)) return ICON_ICO;
  if (fs.existsSync(ICON_PNG)) return ICON_PNG;
  return undefined;
}

function checkHttpOk(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 400);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function checkAppHealth(timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(`http://${API_HOST}:${API_PORT}/api/health`, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        resolve(res.statusCode === 200 && body.includes('rtc-collab-server'));
      });
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForBackend(timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await checkAppHealth()) return true;
    await new Promise((r) => setTimeout(r, 350));
  }
  return false;
}

function findAvailablePort(preferred) {
  return new Promise((resolve, reject) => {
    const tester = net.createServer();
    tester.once('error', () => {
      const fallback = net.createServer();
      fallback.once('error', reject);
      fallback.listen(0, () => {
        const addr = fallback.address();
        fallback.close(() => resolve(addr.port));
      });
    });
    tester.listen(preferred, () => {
      tester.close(() => resolve(preferred));
    });
  });
}

async function ensureBackendRunning(frontendUrl) {
  if (await checkAppHealth()) {
    return;
  }

  const entry = path.join(SERVER_DIR, 'src', 'index.js');
  if (!fs.existsSync(entry)) {
    throw new Error(`Backend entry not found at:\n${entry}`);
  }

  // Use a writable directory for uploads when packaged.
  const dataDir = IS_PACKAGED ? app.getPath('userData') : SERVER_DIR;
  fs.mkdirSync(dataDir, { recursive: true });

  managedServerProcess = spawn(process.execPath, [entry], {
    cwd: dataDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_PATH: path.join(SERVER_DIR, 'node_modules'),
      PORT: String(API_PORT),
      CLIENT_ORIGIN: frontendUrl,
    },
    stdio: 'ignore',
    windowsHide: true,
  });

  managedServerProcess.on('exit', () => {
    managedServerProcess = null;
  });

  const ok = await waitForBackend(25000);
  if (!ok) {
    throw new Error('The local EchoSpace backend server failed to start on port 4000.');
  }
}

function proxyHttpRequest(req, res) {
  const proxyReq = http.request(
    {
      hostname: API_HOST,
      port: API_PORT,
      path: req.url,
      method: req.method,
      headers: {
        ...req.headers,
        host: `${API_HOST}:${API_PORT}`,
      },
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res, { end: true });
    }
  );

  proxyReq.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
    }
    res.end(JSON.stringify({ error: 'Backend server unavailable' }));
  });

  req.pipe(proxyReq, { end: true });
}

function proxyWebSocketUpgrade(req, clientSocket, head) {
  const serverSocket = net.connect(API_PORT, API_HOST, () => {
    const headerLines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i];
      const value = req.rawHeaders[i + 1];
      if (name.toLowerCase() === 'host') {
        headerLines.push(`Host: ${API_HOST}:${API_PORT}`);
      } else {
        headerLines.push(`${name}: ${value}`);
      }
    }
    serverSocket.write(headerLines.join('\r\n') + '\r\n\r\n');
    if (head && head.length) serverSocket.write(head);
    clientSocket.pipe(serverSocket);
    serverSocket.pipe(clientSocket);
  });

  serverSocket.on('error', () => clientSocket.destroy());
  clientSocket.on('error', () => serverSocket.destroy());
}

function serveStaticFile(req, res) {
  const rawPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const safePath = path.normalize(rawPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(CLIENT_DIST_DIR, safePath);

  if (!filePath.startsWith(CLIENT_DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(CLIENT_DIST_DIR, 'index.html');
  }

  if (!fs.existsSync(filePath)) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`client/dist is missing at ${CLIENT_DIST_DIR}.`);
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

async function ensureFrontendRunning() {
  if (await checkHttpOk(`http://localhost:${frontendPort}/`)) {
    return `http://localhost:${frontendPort}`;
  }

  frontendPort = await findAvailablePort(frontendPort);

  staticServer = http.createServer((req, res) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath.startsWith('/api') || urlPath.startsWith('/socket.io')) {
      proxyHttpRequest(req, res);
      return;
    }
    serveStaticFile(req, res);
  });

  staticServer.on('upgrade', (req, socket, head) => {
    if ((req.url || '').startsWith('/socket.io')) {
      proxyWebSocketUpgrade(req, socket, head);
    } else {
      socket.destroy();
    }
  });

  await new Promise((resolve, reject) => {
    staticServer.once('error', reject);
    staticServer.listen(frontendPort, resolve);
  });

  return `http://localhost:${frontendPort}`;
}

function setupPermissions() {
  const allowed = new Set(['media', 'display-capture', 'notifications', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(allowed.has(permission));
  });

  if (typeof session.defaultSession.setDisplayMediaRequestHandler === 'function') {
    session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
        if (sources.length > 0) {
          callback({ video: sources[0] });
        } else {
          callback({});
        }
      } catch {
        callback({});
      }
    });
  }
}

async function createWindow() {
  const url = await ensureFrontendRunning();
  await ensureBackendRunning(url);

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 560,
    title: 'EchoSpace',
    icon: resolveIconPath(),
    backgroundColor: '#f4f7fb',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    shell.openExternal(targetUrl);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(url);
}

function cleanup() {
  if (staticServer) {
    staticServer.close();
    staticServer = null;
  }
  if (managedServerProcess && !managedServerProcess.killed) {
    managedServerProcess.kill();
    managedServerProcess = null;
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.setAppUserModelId('com.echospace.desktop');

  app.whenReady().then(async () => {
    setupPermissions();
    await createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  }).catch((err) => {
    const message = err?.stack || err?.message || String(err);
    console.error('Failed to start EchoSpace Desktop:', message);
    dialog.showErrorBox('EchoSpace Failed to Start', message);
    cleanup();
    app.quit();
  });

  app.on('window-all-closed', () => {
    cleanup();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', cleanup);
}
