# 🎅 Santa Claus Photo Booth

Photo booth Natal untuk **Rukun Maka'ampit Desa Kembuan Satu**. Ambil foto, pasang bingkai Natal, unduh hasilnya.

Dibuat dengan **HTML + CSS + JavaScript murni** (Canvas API). Tanpa framework, tanpa build step, tanpa library eksternal.

---

## 🌐 Jalankan di GitHub Pages (online, gratis)

Repo ini sudah dikonfigurasi untuk **GitHub Pages** lewat GitHub Actions (`.github/workflows/deploy-pages.yml`).

Cara aktifkan (sekali saja, di browser):

1. Buka repo ini di GitHub → **Settings** → **Pages**
2. **Source** → pilih **GitHub Actions**
3. Tunggu workflow "Deploy to GitHub Pages" selesai (±1 menit)
4. Alamatnya: `https://<username-anda>.github.io/<nama-repo>/`

Setiap kali ada `git push` ke branch `main`, situs otomatis diperbarui.

> **Catatan:** GitHub Pages hanya menyajikan berkas statis, jadi `server.js` **tidak** berjalan di sana. Efeknya: hasil foto diunduh ke folder **Unduhan** browserinstead dari folder `output`. Aplikasi otomatis memakai unduhan browser sebagai cadangan, jadi semuanya tetap berfungsi normal.

---

## 💻 Jalankan di komputer sendiri (fungsi penuh)

Untukevent di lokasi, jalankan server lokal supaya foto langsung tersimpan di folder `output`:

```bash
node server.js
```

Lalu buka <http://localhost:4173>. Browser akan terbuka otomatis.

Alternatif Windows: klik dua kali `start.bat`.

Butuh **Node.js 18+** ([unduh](https://nodejs.org)).

---

## 📁 Struktur berkas

```
├── index.html          # Struktur halaman + SVG icon sprite
├── style.css           # Tampilan & layout ( responsif )
├── script.js           # Logika photo booth (Canvas, zoom, ekspor)
├── server.js           # Server statis + API simpan ke ./output
├── start.bat           # Pintasan menjalankan server di Windows
├── package.json        # npm start -> node server.js
├── assets/
│   ├── logo.png        # Logo rukun
│   ├── overlay.svg     # Bingkai Natal (transparan)  ← yang dipakai
│   ├── overlay1.png    # Bingkai cadangan
│   └── overlay.png     # Bingkai cadangan
├── output/             # Hasil foto (diabaikan oleh git)
└── .github/workflows/  # Auto-deploy ke GitHub Pages
```

---

## 🎨 Mengganti bingkai

Ganti nama file bingkai di [script.js:23](script.js#L23):

```js
const OVERLAY_SRC = 'assets/overlay.svg';
```

Bisa berupa PNG, JPG, atau SVG. Yang penting punya area transparan.

---

## ⚙️ Opsi lain

| Opsi | Fungsi |
|---|---|
| `npm start` | Sama dengan `node server.js` |
| Ganti port | Windows: `set PORT=4200 && node server.js` · Linux/Mac: `PORT=4200 node server.js` |

---

© Rukun Maka'ampit Desa Kembuan Satu
