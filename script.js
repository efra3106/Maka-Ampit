/* ==========================================================================
   SANTA CLAUS PHOTO BOOTH – Rukun Maka’ampit Desa Kembuan Satu
   JavaScript murni (Vanilla JS) + Canvas API. Tanpa backend dan tanpa library.

   Cara kerja singkat
   ------------------
   1. Seluruh posisi foto disimpan dalam satuan "relatif" (bukan piksel):
        zoom : 1 = foto menutupi penuh bingkai (seperti CSS object-fit: cover)
        ox,oy: pergeseran pusat foto, dalam satuan lebar bingkai
   2. Fungsi drawScene() menggambar: latar -> foto -> overlay.
      Fungsi yang SAMA dipakai untuk preview dan untuk ekspor, hanya ukuran
      kanvasnya yang berbeda. Karena itu hasil unduhan selalu persis seperti preview.
   3. Overlay selalu menempel di dasar bingkai, lebarnya = lebar kanvas,
      tingginya mengikuti proporsi aslinya. Overlay tidak ikut bergeser.
   ========================================================================== */

(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     1. KONFIGURASI
     ------------------------------------------------------------------------ */
  const OVERLAY_SRC = 'assets/overlay.svg';  // bisa diganti dengan PNG, JPG, dsb. (akan diproses agar transparan)
  const BASE_FILENAME = 'SantaClaus_Makaampit_KembuanSatu';
  const NAME_KEY = 'photobooth.childName';     // nama anak diingat antar kunjungan

  // Ukuran dasar hasil unduhan per rasio. Resolusi tinggi = dikali HD_FACTOR.
  const RATIOS = {
    '4:3':  { rw: 4,  rh: 3,  w: 1600, h: 1200 },
    '16:9': { rw: 16, rh: 9,  w: 1920, h: 1080 },
    '1:1':  { rw: 1,  rh: 1,  w: 1440, h: 1440 },
  };
  const HD_FACTOR = 2;            // 3200x2400, 3840x2160, 2880x2880 (aman untuk batas kanvas HP)

  const ZOOM_MIN = 0.2;
  const ZOOM_MAX = 5;
  const MAX_PHOTO_SIDE = 5000;    // foto lebih besar dari ini diperkecil agar hemat memori HP
  const NUDGE_STEP = 0.02;        // sekali klik tombol arah = 2% lebar bingkai
  const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const ALLOWED_EXT = /\.(jpe?g|png|webp)$/i;

  /* ------------------------------------------------------------------------
     2. ELEMEN DOM
     ------------------------------------------------------------------------ */
  const $ = (id) => document.getElementById(id);
  const el = {
    stage: $('stage'), frame: $('frame'), canvas: $('preview'),
    empty: $('emptyState'), dropVeil: $('dropVeil'),
    busy: $('busy'), busyText: $('busyText'),
    fileInput: $('fileInput'), fileName: $('fileName'),
    btnUpload: $('btnUpload'), btnUploadLabel: $('btnUploadLabel'),
    btnEmptyUpload: $('btnEmptyUpload'), btnRemove: $('btnRemove'),
    zoomSlider: $('zoomSlider'), zoomValue: $('zoomValue'),
    btnZoomIn: $('btnZoomIn'), btnZoomOut: $('btnZoomOut'),
    btnContrastIn: $('btnContrastIn'), btnContrastOut: $('btnContrastOut'),
    contrastSlider: $('contrastSlider'), contrastValue: $('contrastValue'),
    btnUp: $('btnUp'), btnDown: $('btnDown'), btnLeft: $('btnLeft'), btnRight: $('btnRight'),
    btnReset: $('btnReset'), btnFit: $('btnFit'),
    btnFullscreen: $('btnFullscreen'), icFull: $('icFull'),
    btnJpg: $('btnJpg'), btnPng: $('btnPng'), btnHd: $('btnHd'),
    sizeJpg: $('sizeJpg'), sizePng: $('sizePng'), sizeHd: $('sizeHd'),
    dlHint: $('dlHint'), toast: $('toast'), overlayNotice: $('overlayNotice'),
    childName: $('childName'), filePreview: $('filePreview'), outHint: $('outHint'),
  };
  const ctx = el.canvas.getContext('2d');

  /* ------------------------------------------------------------------------
     3. STATE
     ------------------------------------------------------------------------ */
  const state = {
    photo: null,         // sumber gambar (ImageBitmap / HTMLImageElement / canvas)
    photoW: 0,
    photoH: 0,
    photoName: '',
    ratio: '4:3',
    zoom: 1,
    contrast: 1,          // 1 = normal, >1 lebih kontras, <1 lebih datar
    ox: 0,               // pergeseran X pusat foto (satuan lebar bingkai)
    oy: 0,               // pergeseran Y pusat foto (satuan lebar bingkai)
    overlay: null,       // overlay yang sudah pasti transparan (canvas / image)
    overlayW: 0,
    overlayH: 0,
    overlayReady: false,
    busy: false,
  };

  /* ------------------------------------------------------------------------
     4. UTILITAS KECIL
     ------------------------------------------------------------------------ */
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  let toastTimer = 0;
  function toast(message, isError = false) {
    el.toast.textContent = message;
    el.toast.classList.toggle('error', isError);
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), isError ? 5000 : 2600);
  }

  function setBusy(on, text = 'Memproses…') {
    state.busy = on;
    el.busy.hidden = !on;
    el.busyText.textContent = text;
    updateUI();
  }

  /* ------------------------------------------------------------------------
     5. OVERLAY – MEMASTIKAN LATAR HITAM MENJADI TRANSPARAN
     File assets/overlay.png yang disertakan sudah transparan. Namun jika Anda
     mengganti dengan file overlay yang latar atasnya masih HITAM SOLID,
     fungsi di bawah mengubah area hitam yang terhubung ke tepi atas menjadi
     transparan secara otomatis (desain overlay itu sendiri tidak diubah).
     ------------------------------------------------------------------------ */

  /** Perlebar mask sejauh r piksel (dilasi kotak, dua lintasan). */
  function dilate(mask, w, h, r) {
    const tmp = new Uint8Array(w * h);
    const out = new Uint8Array(w * h);
    const pre = new Int32Array(Math.max(w, h) + 1);

    for (let y = 0; y < h; y++) {                      // lintasan horizontal
      const row = y * w;
      for (let x = 0; x < w; x++) pre[x + 1] = pre[x] + mask[row + x];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = pre[Math.min(w, x + r + 1)] - pre[Math.max(0, x - r)] > 0 ? 1 : 0;
      }
    }
    for (let x = 0; x < w; x++) {                      // lintasan vertikal
      for (let y = 0; y < h; y++) pre[y + 1] = pre[y] + tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = pre[Math.min(h, y + r + 1)] - pre[Math.max(0, y - r)] > 0 ? 1 : 0;
      }
    }
    return out;
  }

  /** Ubah piksel hitam yang terhubung ke tepi atas menjadi transparan (in-place). */
  function keyOutBlack(d, w, h) {
    const DARK = 40, RAMP = 100, RADIUS = 6;
    const n = w * h;
    const bg = new Uint8Array(n);
    const stack = new Int32Array(n);
    let sp = 0;

    const maxc = (i) => Math.max(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    const push = (i) => { if (!bg[i] && maxc(i) < DARK) { bg[i] = 1; stack[sp++] = i; } };

    for (let x = 0; x < w; x++) push(x);               // benih: baris paling atas
    while (sp > 0) {
      const i = stack[--sp];
      const x = i % w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < n - w) push(i + w);
    }

    const near = dilate(bg, w, h, RADIUS);
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      if (bg[i]) { d[p + 3] = 0; continue; }
      if (!near[i]) continue;                          // jauh dari latar: biarkan solid
      const m = maxc(i);
      if (m < DARK || m >= RAMP) continue;             // hitam di dalam desain / sudah terang
      // Tepi halus: transparansi bertahap + warna dinormalkan agar tidak ada garis hitam
      const k = RAMP / m;
      d[p]     = Math.min(255, d[p] * k);
      d[p + 1] = Math.min(255, d[p + 1] * k);
      d[p + 2] = Math.min(255, d[p + 2] * k);
      d[p + 3] = Math.round(((m - DARK) / (RAMP - DARK)) * 255);
    }
    return d;
  }

  /** Kembalikan overlay yang sudah transparan; proses otomatis bila masih hitam solid. */
  function ensureTransparent(img) {
    const w = img.naturalWidth, h = img.naturalHeight;
    try {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const cx = c.getContext('2d', { willReadFrequently: true });
      cx.drawImage(img, 0, 0);
      const data = cx.getImageData(0, 0, w, h);
      // Sudah transparan? (cek empat sudut atas)
      const a = (x, y) => data.data[(y * w + x) * 4 + 3];
      const alreadyTransparent = a(0, 0) < 250 && a(w - 1, 0) < 250 && a(w >> 1, 0) < 250;
      if (alreadyTransparent) return img;
      keyOutBlack(data.data, w, h);
      cx.putImageData(data, 0, 0);
      return c;
    } catch (err) {
      // Mis. dibuka lewat file:// sehingga piksel tidak boleh dibaca: pakai apa adanya.
      console.warn('Overlay dipakai apa adanya:', err);
      return img;
    }
  }

  function loadOverlay() {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        state.overlay = ensureTransparent(img);
        state.overlayW = img.naturalWidth;
        state.overlayH = img.naturalHeight;
        state.overlayReady = true;
        el.overlayNotice.hidden = true;
        resolve(true);
      };
      img.onerror = () => {
        state.overlayReady = false;
        el.overlayNotice.hidden = false;
        resolve(false);
      };
      img.src = OVERLAY_SRC;
    });
  }
  const overlayPromise = loadOverlay().then((ok) => { updateUI(); requestRender(); return ok; });

  /* ------------------------------------------------------------------------
     6a. KONTRAS GAMBAR
     ------------------------------------------------------------------------
     Cara cepat : ctx.filter = 'contrast(k)'  (Chrome/Edge/Firefox/Safari 16.4+)
     Cara cadangan: olah piksel foto sendiri, hasilnya di-cache supaya tidak
                    dihitung ulang setiap kali preview digambar ulang.
     ---------------------------------------------------------------------- */
  let processedCache = null;              // { contrast, canvas }

  /** Apakah konteks kanvas mendukung ctx.filter? */
  function supportsFilter(c) {
    try {
      c.filter = 'contrast(1)';
      const ok = c.filter === 'contrast(1)';
      c.filter = 'none';
      return ok;
    } catch (_) { return false; }
  }

  /** Salinan foto dengan kontras dinaikkan (dipakai bila ctx.filter tidak ada). */
  function processedPhoto() {
    if (!state.photo) return null;
    if (processedCache && processedCache.contrast === state.contrast) return processedCache.canvas;

    const w = state.photoW, h = state.photoH;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const cx = c.getContext('2d', { willReadFrequently: true });
    try {
      cx.drawImage(state.photo, 0, 0, w, h);
      const img = cx.getImageData(0, 0, w, h);
      const d = img.data;
      const k = state.contrast;
      for (let i = 0; i < d.length; i += 4) {
        d[i]     = clamp((d[i]     - 127.5) * k + 127.5, 0, 255);
        d[i + 1] = clamp((d[i + 1] - 127.5) * k + 127.5, 0, 255);
        d[i + 2] = clamp((d[i + 2] - 127.5) * k + 127.5, 0, 255);
      }
      cx.putImageData(img, 0, 0);
    } catch (err) {
      console.warn('Kontras diolah manual gagal:', err);
    }
    processedCache = { contrast: state.contrast, canvas: c };
    return c;
  }

  /* ------------------------------------------------------------------------
     6. MENGGAMBAR ADEGAN (dipakai preview DAN ekspor)
     ------------------------------------------------------------------------ */
  function drawScene(c, W, H) {
    // Latar (terlihat bila foto di-zoom keluar / tidak memenuhi bingkai)
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#2a0e10');
    g.addColorStop(1, '#120708');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);

    // Foto
    if (state.photo) {
      const cover = Math.max(W / state.photoW, H / state.photoH);
      const s = cover * state.zoom;
      const dw = state.photoW * s;
      const dh = state.photoH * s;
      const cx = W / 2 + state.ox * W;
      const cy = H / 2 + state.oy * W;
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';

      // Kontras: pakai ctx.filter bila browser mendukung (cepat & Gratis),
      // kalau tidak, olah piksel foto secara manual.
      const fast = state.contrast !== 1 && supportsFilter(c);
      if (fast) c.filter = 'contrast(' + state.contrast + ')';
      const src = (state.contrast === 1 || fast) ? state.photo : (processedPhoto() || state.photo);
      c.drawImage(src, cx - dw / 2, cy - dh / 2, dw, dh);
      if (fast) c.filter = 'none';                      // overlay tidak ikut dikontras
    }

    // Overlay: selalu di atas foto, menempel di dasar, lebar = lebar kanvas,
    // proporsi asli dipertahankan, tidak terpengaruh posisi foto.
    if (state.overlayReady) {
      const ow = W;
      const oh = W * (state.overlayH / state.overlayW);
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(state.overlay, 0, H - oh, ow, oh);
    }
  }

  /* ------------------------------------------------------------------------
     7. PREVIEW (kanvas mengikuti ukuran tampilan x devicePixelRatio)
     ------------------------------------------------------------------------ */
  let renderQueued = false;
  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; renderPreview(); });
  }

  function renderPreview() {
    const rect = el.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(rect.width * dpr);
    const H = Math.round(rect.height * dpr);
    if (el.canvas.width !== W || el.canvas.height !== H) {
      el.canvas.width = W;
      el.canvas.height = H;
    }
    drawScene(ctx, W, H);
  }

  new ResizeObserver(requestRender).observe(el.frame);
  window.addEventListener('resize', requestRender);

  /* ------------------------------------------------------------------------
     8. TRANSFORMASI FOTO (zoom, geser, reset, fit)
     ------------------------------------------------------------------------ */
  const ratioInfo = () => RATIOS[state.ratio];

  /** Jaga agar foto tidak bisa digeser sepenuhnya keluar dari bingkai. */
  function clampOffsets() {
    if (!state.photo) return;
    const { rw, rh } = ratioInfo();
    const frameH = rh / rw;                              // tinggi bingkai (satuan lebar)
    const cover = Math.max(1 / state.photoW, frameH / state.photoH);
    const s = cover * state.zoom;
    const dw = state.photoW * s;
    const dh = state.photoH * s;
    const margin = 0.12;                                 // minimal 12% lebar harus tetap terlihat
    const maxX = 0.5 + dw / 2 - margin;
    const maxY = frameH / 2 + dh / 2 - margin;
    state.ox = clamp(state.ox, -maxX, maxX);
    state.oy = clamp(state.oy, -maxY, maxY);
  }

  /** Ubah zoom dengan titik jangkar (ax, ay: relatif terhadap pusat bingkai, satuan lebar). */
  function setZoom(next, ax = 0, ay = 0) {
    if (!state.photo) return;
    next = clamp(next, ZOOM_MIN, ZOOM_MAX);
    const k = next / state.zoom;
    state.ox = ax + (state.ox - ax) * k;                 // titik di bawah jangkar tetap diam
    state.oy = ay + (state.oy - ay) * k;
    state.zoom = next;
    clampOffsets();
    updateUI();
    requestRender();
  }

  function nudge(dx, dy) {
    if (!state.photo) return;
    state.ox += dx;
    state.oy += dy;
    clampOffsets();
    requestRender();
  }

  function resetPosition() {
    state.zoom = 1; state.ox = 0; state.oy = 0;
    updateUI(); requestRender();
  }

  /** Fit to Frame: seluruh foto terlihat di dalam bingkai (tanpa terpotong). */
  function fitToFrame() {
    if (!state.photo) return;
    const { rw, rh } = ratioInfo();
    const coverScale = Math.max(rw / state.photoW, rh / state.photoH);
    const containScale = Math.min(rw / state.photoW, rh / state.photoH);
    state.zoom = clamp(containScale / coverScale, ZOOM_MIN, ZOOM_MAX);
    state.ox = 0; state.oy = 0;
    updateUI(); requestRender();
  }

  /** Atur kontras: 50% = sangat datar, 100% = normal, 200% = sangat kontras. */
  function setContrast(percent) {
    state.contrast = clamp(Number(percent) / 100, 0.5, 2);
    updateUI();
    requestRender();
  }

  function setRatio(key) {
    if (!RATIOS[key]) return;
    state.ratio = key;
    const { rw, rh } = RATIOS[key];
    el.frame.style.setProperty('--rw', rw);
    el.frame.style.setProperty('--rh', rh);
    clampOffsets();
    updateUI();
    requestRender();
  }

  /* ------------------------------------------------------------------------
     9. MEMUAT FOTO (dengan penanganan orientasi EXIF dari HP)
     ------------------------------------------------------------------------ */
  function isAllowedFile(file) {
    return ALLOWED_TYPES.includes(file.type) || ALLOWED_EXT.test(file.name || '');
  }

  /** Perkecil bila terlalu besar (mencegah kehabisan memori di HP). */
  function limitSize(source, w, h) {
    const longest = Math.max(w, h);
    if (longest <= MAX_PHOTO_SIDE) return { source, w, h };
    const k = MAX_PHOTO_SIDE / longest;
    const c = document.createElement('canvas');
    c.width = Math.round(w * k);
    c.height = Math.round(h * k);
    const cx = c.getContext('2d');
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(source, 0, 0, c.width, c.height);
    if (source.close) source.close();
    return { source: c, w: c.width, h: c.height };
  }

  async function decodeFile(file) {
    // Jalur utama: createImageBitmap menerapkan orientasi EXIF secara eksplisit.
    if ('createImageBitmap' in window) {
      try {
        const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
        return limitSize(bmp, bmp.width, bmp.height);
      } catch (_) { /* browser lama: lanjut ke jalur cadangan */ }
    }
    // Jalur cadangan: <img> (browser modern otomatis memutar sesuai EXIF).
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('Gagal membaca gambar'));
        im.src = url;
      });
      return limitSize(img, img.naturalWidth, img.naturalHeight);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function loadPhotoFile(file) {
    if (!file) return;
    if (!isAllowedFile(file)) {
      toast('Format tidak didukung. Gunakan JPG, JPEG, PNG, atau WEBP.', true);
      return;
    }
    setBusy(true, 'Membaca foto…');
    try {
      const { source, w, h } = await decodeFile(file);
      releasePhoto();
      state.photo = source;
      state.photoW = w;
      state.photoH = h;
      state.photoName = file.name || 'foto';
      state.zoom = 1; state.ox = 0; state.oy = 0;
      state.contrast = 1;                                // kontras kembali normal untuk foto baru
      el.frame.classList.add('has-photo');
      toast('Foto dimuat. Seret untuk mengatur posisi.');
    } catch (err) {
      console.error(err);
      toast('Foto tidak dapat dibaca. Coba pilih file lain.', true);
    } finally {
      setBusy(false);
      updateUI();
      requestRender();
    }
  }

  function releasePhoto() {
    if (state.photo && typeof state.photo.close === 'function') state.photo.close();
    state.photo = null;
    processedCache = null;                              // cache kontras bukan untuk foto baru
  }

  function removePhoto() {
    releasePhoto();
    state.photoW = state.photoH = 0;
    state.photoName = '';
    state.zoom = 1; state.ox = 0; state.oy = 0;
    el.frame.classList.remove('has-photo');
    el.fileInput.value = '';
    updateUI();
    requestRender();
  }

  /* ------------------------------------------------------------------------
     10. INTERAKSI: drag, pinch, roda mouse, keyboard
     ------------------------------------------------------------------------ */
  const pointers = new Map();     // pointerId -> {x, y}
  let pinch = null;               // {dist, zoom, midX, midY}

  const frameRect = () => el.canvas.getBoundingClientRect();

  /** Koordinat layar -> relatif terhadap pusat bingkai dalam satuan lebar bingkai. */
  function toAnchor(clientX, clientY) {
    const r = frameRect();
    return { ax: (clientX - r.left - r.width / 2) / r.width, ay: (clientY - r.top - r.height / 2) / r.width };
  }

  function pinchMetrics() {
    const [a, b] = [...pointers.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2 };
  }

  el.canvas.addEventListener('pointerdown', (e) => {
    if (!state.photo || state.busy) return;
    el.canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    el.canvas.classList.add('is-dragging');
    el.canvas.focus({ preventScroll: true });
    if (pointers.size === 2) pinch = { ...pinchMetrics(), zoom: state.zoom };
  });

  el.canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const r = frameRect();

    if (pointers.size === 1) {
      nudge((e.clientX - p.x) / r.width, (e.clientY - p.y) / r.width);
      p.x = e.clientX; p.y = e.clientY;
    } else if (pointers.size === 2 && pinch) {
      const before = pinchMetrics();
      p.x = e.clientX; p.y = e.clientY;
      const now = pinchMetrics();
      // geser mengikuti titik tengah dua jari, lalu zoom di titik tengah
      state.ox += (now.midX - before.midX) / r.width;
      state.oy += (now.midY - before.midY) / r.width;
      const { ax, ay } = toAnchor(now.midX, now.midY);
      setZoom(pinch.zoom * (now.dist / pinch.dist), ax, ay);
    }
  });

  function endPointer(e) {
    pointers.delete(e.pointerId);
    pinch = null;                                      // sisa satu jari tetap bisa menggeser
    if (pointers.size === 0) el.canvas.classList.remove('is-dragging');
  }
  el.canvas.addEventListener('pointerup', endPointer);
  el.canvas.addEventListener('pointercancel', endPointer);

  el.canvas.addEventListener('wheel', (e) => {
    if (!state.photo) return;
    e.preventDefault();
    const { ax, ay } = toAnchor(e.clientX, e.clientY);
    setZoom(state.zoom * Math.exp(-e.deltaY * 0.0015), ax, ay);
  }, { passive: false });

  el.canvas.addEventListener('keydown', (e) => {
    if (!state.photo) return;
    const step = e.shiftKey ? NUDGE_STEP * 4 : NUDGE_STEP / 2;
    const map = {
      ArrowLeft: () => nudge(-step, 0), ArrowRight: () => nudge(step, 0),
      ArrowUp: () => nudge(0, -step),   ArrowDown: () => nudge(0, step),
      '+': () => setZoom(state.zoom * 1.08), '=': () => setZoom(state.zoom * 1.08),
      '-': () => setZoom(state.zoom / 1.08), '0': resetPosition,
    };
    if (map[e.key]) { e.preventDefault(); map[e.key](); }
  });

  /* ------------------------------------------------------------------------
     11. TOMBOL & KONTROL PANEL
     ------------------------------------------------------------------------ */
  /** Tombol yang berulang saat ditahan (untuk geser/zoom halus). */
  function bindRepeat(btn, fn) {
    let t = 0, iv = 0;
    const stop = () => { clearTimeout(t); clearInterval(iv); };
    btn.addEventListener('pointerdown', (e) => {
      if (btn.disabled) return;
      e.preventDefault();
      fn();
      t = setTimeout(() => { iv = setInterval(fn, 50); }, 350);
    });
    ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach((ev) => btn.addEventListener(ev, stop));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); }
    });
  }

  bindRepeat(el.btnLeft,  () => nudge(-NUDGE_STEP, 0));
  bindRepeat(el.btnRight, () => nudge(NUDGE_STEP, 0));
  bindRepeat(el.btnUp,    () => nudge(0, -NUDGE_STEP));
  bindRepeat(el.btnDown,  () => nudge(0, NUDGE_STEP));
  bindRepeat(el.btnZoomIn,  () => setZoom(state.zoom * 1.04));
  bindRepeat(el.btnZoomOut, () => setZoom(state.zoom / 1.04));

  el.zoomSlider.addEventListener('input', () => setZoom(Number(el.zoomSlider.value) / 100));

  /* Kontras */
  bindRepeat(el.btnContrastOut, () => setContrast(Math.round(state.contrast * 100) - 4));
  bindRepeat(el.btnContrastIn,  () => setContrast(Math.round(state.contrast * 100) + 4));
  el.contrastSlider.addEventListener('input', () => setContrast(Number(el.contrastSlider.value)));
  el.btnReset.addEventListener('click', resetPosition);
  el.btnFit.addEventListener('click', fitToFrame);
  el.btnRemove.addEventListener('click', () => { removePhoto(); toast('Foto dihapus.'); });

  document.querySelectorAll('input[name="ratio"]').forEach((r) =>
    r.addEventListener('change', () => { if (r.checked) setRatio(r.value); }));

  /* Nama anak -> nama file */
  try {
    const saved = localStorage.getItem(NAME_KEY);
    if (saved) el.childName.value = saved;
  } catch (_) { /* localStorage mungkin diblokir */ }

  el.childName.addEventListener('input', () => {
    try { localStorage.setItem(NAME_KEY, el.childName.value); } catch (_) { /* abaikan */ }
    updateUI();
  });

  /* Upload */
  const openPicker = () => el.fileInput.click();
  el.btnUpload.addEventListener('click', openPicker);
  el.btnEmptyUpload.addEventListener('click', openPicker);
  el.fileInput.addEventListener('change', async () => {
    const file = el.fileInput.files && el.fileInput.files[0];
    await loadPhotoFile(file);
    el.fileInput.value = '';                           // izinkan memilih file yang sama lagi
  });

  /* Drag & drop file ke halaman */
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');

  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    el.dropVeil.hidden = false;
  });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) el.dropVeil.hidden = true;
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();                                // cegah browser membuka file
    dragDepth = 0;
    el.dropVeil.hidden = true;
    const file = [...e.dataTransfer.files].find(isAllowedFile) || e.dataTransfer.files[0];
    loadPhotoFile(file);
  });

  /* Layar penuh (dengan cadangan CSS untuk iPhone yang tidak mendukung Fullscreen API) */
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  const isPseudoFull = () => el.stage.classList.contains('pseudo-full');

  function syncFullscreenButton() {
    const on = !!fsElement() || isPseudoFull();
    el.btnFullscreen.setAttribute('aria-pressed', String(on));
    el.btnFullscreen.setAttribute('aria-label', on ? 'Keluar dari layar penuh' : 'Pratinjau layar penuh');
    el.btnFullscreen.title = on ? 'Keluar dari layar penuh' : 'Layar penuh';
    el.icFull.firstElementChild.setAttribute('href', on ? '#i-exit' : '#i-full');
    requestRender();
  }

  function toggleFullscreen() {
    if (fsElement()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    if (isPseudoFull()) { el.stage.classList.remove('pseudo-full'); syncFullscreenButton(); return; }

    const enterPseudo = () => { el.stage.classList.add('pseudo-full'); syncFullscreenButton(); };
    const req = el.stage.requestFullscreen || el.stage.webkitRequestFullscreen;
    if (!req) return enterPseudo();
    try {
      const p = req.call(el.stage);
      if (p && p.catch) p.catch(enterPseudo);
    } catch (_) { enterPseudo(); }
  }
  el.btnFullscreen.addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', syncFullscreenButton);
  document.addEventListener('webkitfullscreenchange', syncFullscreenButton);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isPseudoFull()) { el.stage.classList.remove('pseudo-full'); syncFullscreenButton(); }
  });

  /* ------------------------------------------------------------------------
     12. EKSPOR / DOWNLOAD
     ------------------------------------------------------------------------ */
  function exportSize(factor) {
    const r = ratioInfo();
    return { w: r.w * factor, h: r.h * factor };
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob gagal'))), type, quality);
    });
  }

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  /* ---- Nama file: memakai nama anak yang diketik pengguna ---- */

  /** Buang karakter terlarang Windows, rapikan spasi, batasi panjang. */
  function sanitizeFileName(raw) {
    const name = String(raw || '')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')     // karakter terlarang Windows
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/, '');                        // titik/spasi di akhir tidak sah
    if (!name) return BASE_FILENAME;
    return name.length > 80 ? name.slice(0, 80).trim() : name;
  }

  /** kind: 'jpg' | 'png' | 'hd' -> nama file akhir. */
  function buildFileName(kind) {
    const ext = kind === 'png' ? '.png' : '.jpg';
    return sanitizeFileName(el.childName.value) + (kind === 'hd' ? '_HD' : '') + ext;
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const s = String(fr.result || '');
        resolve(s.slice(s.indexOf(',') + 1));           // buang prefiks "data:...;base64,"
      };
      fr.onerror = () => reject(new Error('Gagal membaca gambar'));
      fr.readAsDataURL(blob);
    });
  }

  /**
   * Simpan ke server lokal (server.js) supaya berkas langsung masuk folder
   * ./output tanpa dialog browser. Mengembalikan info berkas yang tersimpan.
   */
  async function saveToOutputFolder(blob, filename) {
    const res = await fetch('./api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: filename, mime: blob.type, data: await blobToBase64(blob) }),
    });
    if (!res.ok) throw new Error('Server menolak penyimpanan (' + res.status + ')');
    const json = await res.json();
    if (!json || json.ok !== true) throw new Error((json && json.error) || 'Gagal menyimpan');
    return json;
  }

  /**
   * True bila aplikasi dibuka lewat server lokal (node server.js).
   * Di GitHub Pages / hosting statis lain, folder output tidak tersedia
   * sehingga hasil foto diunduh lewat browser.
   */
  function isLocalServer() {
    const h = location.hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  }

  /** Periksa apakah server lokal aktif (untuk menampilkan folder tujuan). */
  async function detectServer() {
    try {
      const res = await fetch('./api/status', { cache: 'no-store' });
      if (!res.ok) throw new Error('status ' + res.status);
      const json = await res.json();
      if (!json || json.ok !== true) throw new Error('status');
      el.outHint.innerHTML = 'Folder tujuan: <code>' + json.outputDir + '</code>';
      el.outHint.classList.remove('small--warn');
    } catch (_) {
      if (isLocalServer()) {
        el.outHint.innerHTML = 'Server lokal belum aktif, file akan masuk folder Unduhan browser. ' +
          'Agar otomatis ke folder <code>output</code>, jalankan <code>node server.js</code> ' +
          'lalu buka <code>http://localhost:4173</code>.';
      } else {
        el.outHint.innerHTML = 'Foto akan otomatis masuk folder <strong>Unduhan</strong> di perangkat ini.';
      }
      el.outHint.classList.add('small--warn');
    }
  }

  /** kind: 'jpg' | 'png' | 'hd' */
  async function exportImage(kind) {
    if (!state.photo || state.busy) return;
    await overlayPromise;                              // pastikan overlay selesai dimuat
    if (!state.overlayReady) {
      toast('Overlay belum tersedia, unduhan dibatalkan.', true);
      return;
    }

    setBusy(true, kind === 'hd' ? 'Merender resolusi tinggi…' : 'Merender gambar…');
    await nextFrame();                                 // beri waktu browser menampilkan indikator

    const { w, h } = exportSize(kind === 'hd' ? HD_FACTOR : 1);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    try {
      drawScene(out.getContext('2d'), w, h);           // fungsi yang sama dengan preview
      const isPng = kind === 'png';
      const blob = await canvasToBlob(out, isPng ? 'image/png' : 'image/jpeg', kind === 'hd' ? 0.98 : 0.95);
      const name = buildFileName(kind);

      try {
        const saved = await saveToOutputFolder(blob, name);
        toast(`Tersimpan di folder output: ${saved.file}`);
      } catch (err) {
        // Server lokal tidak aktif: unduh lewat browser seperti biasa.
        console.warn('Simpan ke folder output gagal, memakai unduhan browser:', err);
        saveBlob(blob, name);
        toast(isLocalServer()
          ? 'Server lokal tidak aktif — file masuk folder Unduhan browser. Jalankan "node server.js" agar tersimpan ke folder output.'
          : 'Foto tersimpan di folder Unduhan browser.', true);
      }
    } catch (err) {
      console.error(err);
      toast('Gagal membuat gambar. Pastikan aplikasi dibuka lewat Live Server, bukan langsung dari file.', true);
    } finally {
      out.width = out.height = 0;                      // lepaskan memori
      setBusy(false);
    }
  }

  el.btnJpg.addEventListener('click', () => exportImage('jpg'));
  el.btnPng.addEventListener('click', () => exportImage('png'));
  el.btnHd.addEventListener('click', () => exportImage('hd'));

  /* ------------------------------------------------------------------------
     13. SINKRONISASI TAMPILAN
     ------------------------------------------------------------------------ */
  function updateUI() {
    const has = !!state.photo;
    const free = has && !state.busy;

    [el.zoomSlider, el.btnZoomIn, el.btnZoomOut, el.btnUp, el.btnDown, el.btnLeft, el.btnRight,
     el.btnReset, el.btnFit, el.contrastSlider, el.btnContrastIn, el.btnContrastOut]
      .forEach((b) => { b.disabled = !free; });
    el.btnRemove.disabled = !free;

    const canExport = free && state.overlayReady;
    [el.btnJpg, el.btnPng, el.btnHd].forEach((b) => { b.disabled = !canExport; });
    el.dlHint.textContent = !has
      ? 'Upload foto terlebih dahulu untuk mengaktifkan unduhan.'
      : 'Hasil unduhan sama persis dengan pratinjau, tanpa watermark.';

    const pct = Math.round(state.zoom * 100);
    el.zoomSlider.value = String(clamp(pct, Number(el.zoomSlider.min), Number(el.zoomSlider.max)));
    el.zoomValue.textContent = pct + '%';

    const cpct = Math.round(state.contrast * 100);
    el.contrastSlider.value = String(clamp(cpct, Number(el.contrastSlider.min), Number(el.contrastSlider.max)));
    el.contrastValue.textContent = cpct + '%';

    el.btnUploadLabel.textContent = has ? 'Ganti Foto' : 'Upload Foto';
    el.fileName.textContent = has ? `${state.photoName} (${state.photoW} × ${state.photoH} px)` : 'Belum ada foto dipilih';

    const s1 = exportSize(1), s2 = exportSize(HD_FACTOR);
    el.sizeJpg.textContent = `${s1.w} × ${s1.h}`;
    el.sizePng.textContent = `${s1.w} × ${s1.h}`;
    el.sizeHd.textContent = `${s2.w} × ${s2.h}`;

    el.filePreview.textContent = buildFileName('jpg');
  }

  /* ------------------------------------------------------------------------
     14. MULAI
     ------------------------------------------------------------------------ */
  setRatio('4:3');
  updateUI();
  requestRender();
  detectServer();                                     // cek apakah server lokal aktif

  // Hook kecil untuk pengujian/penelusuran masalah lewat Console browser
  window.__photobooth = { state, drawScene, exportSize };
})();
