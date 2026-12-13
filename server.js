/* ==========================================================================
   SANTA CLAUS PHOTO BOOTH – server lokal
   --------------------------------------------------------------------------
   Fungsi:
     1. Menyajikan berkas statis (index.html, style.css, script.js, assets/).
     2. Menyimpan hasil unduhan LANGSUNG ke folder  ./output
        tanpa dialog "Simpan Sebagai" browser.

   Cara pakai:
     node server.js        ->  buka http://localhost:4173
   (Tidak memakai library apa pun; hanya modul bawaan Node.js)
   ========================================================================== */

'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { spawn } = require('child_process');

const ROOT = __dirname;
const OUTPUT_DIR = path.join(ROOT, 'output');
const PORT = Number(process.env.PORT) || 4173;
const HOST = '127.0.0.1';
const MAX_BODY = 80 * 1024 * 1024;           // 80 MB (cukup untuk PNG HD)

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  '.gif':  'image/gif',
};

const EXT_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/png':  '.png',
  'image/webp': '.webp',
};

/* ------------------------------------------------------------------------
   Utilitas
   ------------------------------------------------------------------------ */

/** Buang karakter terlarang Windows + rapikan spasi. */
function safeFileName(raw, fallback) {
  let name = String(raw || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')   // karakter terlarang Windows
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');                      // titik/spasi di akhir tidak sah
  if (!name) name = fallback;
  if (name.length > 80) name = name.slice(0, 80).trim();
  return name;
}

function sendJson(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('Data terlalu besar')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Cari nama yang belum terpakai: "Ani.jpg" -> "Ani (2).jpg", "Ani (3).jpg" ... */
async function uniquePath(dir, fileName) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);
  let candidate = path.join(dir, fileName);
  let i = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
    i += 1;
  }
  return candidate;
}

/* ------------------------------------------------------------------------
   Penyimpanan hasil ke folder output
   ------------------------------------------------------------------------ */
async function handleSave(req, res) {
  let payload;
  try {
    const raw = await readBody(req);
    payload = JSON.parse(raw.toString('utf8') || '{}');
  } catch (err) {
    sendJson(res, 400, { ok: false, error: 'Permintaan tidak valid: ' + err.message });
    return;
  }

  const mime = String(payload.mime || '');
  const ext = EXT_BY_MIME[mime];
  if (!ext) { sendJson(res, 400, { ok: false, error: 'Format gambar tidak didukung' }); return; }

  const base64 = String(payload.data || '').replace(/^data:[^;]+;base64,/, '');
  if (!base64) { sendJson(res, 400, { ok: false, error: 'Data gambar kosong' }); return; }

  // Pisahkan ekstensi dulu, agar sanitasi tidak merusak akhiran ".jpg"/".png".
  const rawName = String(payload.name || '');
  const rawExt = path.extname(rawName);
  const stem = rawExt && EXT_BY_MIME[mime] ? rawName.slice(0, -rawExt.length) : rawName;
  const finalName = safeFileName(stem, 'SantaClaus_Makaampit_KembuanSatu') + ext;

  let buf;
  try {
    buf = Buffer.from(base64, 'base64');
  } catch (_) {
    sendJson(res, 400, { ok: false, error: 'Data gambar rusak' });
    return;
  }
  if (!buf.length) { sendJson(res, 400, { ok: false, error: 'Data gambar kosong' }); return; }

  try {
    await fsp.mkdir(OUTPUT_DIR, { recursive: true });
    const target = await uniquePath(OUTPUT_DIR, finalName);
    await fsp.writeFile(target, buf);
    sendJson(res, 200, {
      ok: true,
      file: path.basename(target),
      path: target,
      folder: OUTPUT_DIR,
    });
    console.log('[simpan] ' + path.basename(target) + '  (' + Math.round(buf.length / 1024) + ' KB)');
  } catch (err) {
    console.error('[simpan] gagal:', err);
    sendJson(res, 500, { ok: false, error: 'Gagal menyimpan berkas: ' + err.message });
  }
}

/* ------------------------------------------------------------------------
   Berkas statis
   ------------------------------------------------------------------------ */
async function handleStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';

  const target = path.resolve(ROOT, '.' + rel);
  if (!target.startsWith(ROOT)) { res.writeHead(403).end('Forbidden'); return; }

  let stat;
  try {
    stat = await fsp.stat(target);
  } catch (_) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 - Berkas tidak ditemukan');
    return;
  }
  if (stat.isDirectory()) { res.writeHead(404).end('404'); return; }

  const type = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stat.size,
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(target).pipe(res);
}

/* ------------------------------------------------------------------------
   Server
   ------------------------------------------------------------------------ */
const server = http.createServer(async (req, res) => {
  const urlPath = req.url || '/';

  if (req.method === 'GET' && urlPath.split('?')[0] === '/api/status') {
    sendJson(res, 200, { ok: true, outputDir: OUTPUT_DIR });
    return;
  }
  if (req.method === 'POST' && urlPath.split('?')[0] === '/api/save') {
    await handleSave(req, res);
    return;
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    await handleStatic(req, res, urlPath);
    return;
  }
  res.writeHead(405).end('Method not allowed');
});

server.listen(PORT, HOST, () => {
  const url = 'http://localhost:' + PORT;
  console.log('');
  console.log('  Santa Claus Photo Booth – server lokal');
  console.log('  Aplikasi  : ' + url);
  console.log('  Folder    : ' + OUTPUT_DIR);
  console.log('  Tekan Ctrl+C untuk menghentikan.');
  console.log('');
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch (_) { /* pembuka browser gagal: tidak masalah */ }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error('Port ' + PORT + ' sedang dipakai. Jalankan dengan port lain, contoh:');
    console.error('   PORT=4200 node server.js');
  } else {
    console.error(err);
  }
  process.exit(1);
});
