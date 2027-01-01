const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, nativeImage } = require('electron');

const ASSETS_DIR = path.join(__dirname, 'assets');
const PNG_PATH = path.join(ASSETS_DIR, 'app-icon.png');
const ICO_PATH = path.join(ASSETS_DIR, 'app-icon.ico');

// EchoSpace emblem: crisp white broadcast/wave pulse rings on an indigo-to-teal squircle.
const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#4f46e5"/>
      <stop offset="55%" stop-color="#2563eb"/>
      <stop offset="100%" stop-color="#0d9488"/>
    </linearGradient>
    <linearGradient id="shine" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.22"/>
      <stop offset="50%" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <filter id="shadow" x="-15%" y="-15%" width="130%" height="130%">
      <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#0f172a" flood-opacity="0.28"/>
    </filter>
  </defs>
  <rect x="24" y="24" width="464" height="464" rx="112" fill="url(#bg)"/>
  <rect x="24" y="24" width="464" height="464" rx="112" fill="url(#shine)"/>
  <rect x="28" y="28" width="456" height="456" rx="108" fill="none" stroke="#ffffff" stroke-opacity="0.2" stroke-width="6"/>
  <g fill="none" stroke="#ffffff" stroke-linecap="round" stroke-linejoin="round" filter="url(#shadow)">
    <!-- Outer echo wave arcs -->
    <path d="M138 148a166 166 0 0 0 0 216" stroke-width="26" stroke-opacity="0.92"/>
    <path d="M374 148a166 166 0 0 1 0 216" stroke-width="26" stroke-opacity="0.92"/>
    <!-- Inner echo wave arcs -->
    <path d="M188 194a96 96 0 0 0 0 124" stroke-width="26"/>
    <path d="M324 194a96 96 0 0 1 0 124" stroke-width="26"/>
    <!-- Central pulse node -->
    <circle cx="256" cy="256" r="34" fill="#ffffff" stroke="none"/>
  </g>
</svg>`;

function buildIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const dir = Buffer.alloc(16 * count);
  let offset = 6 + 16 * count;
  const buffers = [];

  for (let i = 0; i < count; i++) {
    const { size, png } = entries[i];
    const base = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, base);
    dir.writeUInt8(size >= 256 ? 0 : size, base + 1);
    dir.writeUInt8(0, base + 2);
    dir.writeUInt8(0, base + 3);
    dir.writeUInt16LE(1, base + 4);
    dir.writeUInt16LE(32, base + 6);
    dir.writeUInt32LE(png.length, base + 8);
    dir.writeUInt32LE(offset, base + 12);
    buffers.push(png);
    offset += png.length;
  }

  return Buffer.concat([header, dir, ...buffers]);
}

async function generate() {
  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  const win = new BrowserWindow({
    show: false,
    width: 512,
    height: 512,
    webPreferences: { offscreen: true, sandbox: true },
  });

  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;background:transparent;overflow:hidden;width:512px;height:512px;}
    canvas{display:block;}
  </style></head><body><canvas id="c" width="512" height="512"></canvas><script>
    window.renderIcon = (svgMarkup) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.getElementById('c');
        const ctx = c.getContext('2d');
        ctx.clearRect(0, 0, 512, 512);
        ctx.drawImage(img, 0, 0, 512, 512);
        resolve(c.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Failed to load SVG'));
      img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgMarkup)));
    });
  </script></body></html>`;

  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  const dataUrl = await win.webContents.executeJavaScript(
    `window.renderIcon(${JSON.stringify(ICON_SVG)})`
  );
  win.destroy();

  const baseImage = nativeImage.createFromDataURL(dataUrl);
  const png256 = baseImage.resize({ width: 256, height: 256, quality: 'best' }).toPNG();
  fs.writeFileSync(PNG_PATH, png256);

  const sizes = [16, 32, 48, 64, 128, 256];
  const entries = sizes.map((size) => ({
    size,
    png: baseImage.resize({ width: size, height: size, quality: 'best' }).toPNG(),
  }));
  fs.writeFileSync(ICO_PATH, buildIco(entries));

  console.log(`Generated ${PNG_PATH} (${png256.length} bytes)`);
  console.log(`Generated ${ICO_PATH} (${fs.statSync(ICO_PATH).size} bytes)`);
}

app.whenReady()
  .then(generate)
  .then(() => app.quit())
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
