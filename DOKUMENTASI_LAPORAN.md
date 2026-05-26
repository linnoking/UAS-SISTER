# Dokumentasi Laporan — Smart Souvenir RFID System

**Mata kuliah:** Sistem Terdistribusi  
**Topik:** Distributed RFID Transaction System (Java RMI + REST)

Dokumen ini siap disalin ke laporan Word/PDF. Sertakan screenshot di folder `docs/laporan/screenshots/` (lihat panduan di bagian 4).

---

## 1. Arsitektur Sistem

### 1.1 Konsep

- **RFID reader / kasir** berperan sebagai **client** (browser dashboard atau CLI).
- **Transaction Server** (`TransactionServer`) berperan sebagai **remote object** Java RMI.
- Semua client mengakses **satu server** yang menyimpan stok barang terpusat.

### 1.2 Diagram arsitektur

```mermaid
flowchart TB
    subgraph clients [Client Layer]
        WEB[Browser Dashboard\nReact :3000]
        CLI[CashierClient CLI]
        TEST[ConcurrencyTest /\nMiddlewareBenchmark]
    end

    subgraph middleware [Middleware Layer]
        VITE[Vite Dev Server\nproxy /api]
        REST[HTTP REST API\nport 8080]
        RMI[RMI Registry\nport 1099]
    end

    subgraph server [Server Layer]
        TS[TransactionServer\nRemote Object]
        DATA[(Stok Barang +\nMutex per RFID)]
    end

    WEB -->|fetch /api/*| VITE
    VITE --> REST
    REST -->|memanggil method Java| TS
    CLI -->|lookup TransactionService| RMI
    TEST --> RMI
    RMI --> TS
    TS --> DATA
```

### 1.3 Dua jalur komunikasi

| Client | Protokol | Port | Keterangan |
|--------|----------|------|------------|
| Web Dashboard | HTTP REST (JSON) | 8080 | Browser tidak bisa RMI langsung → REST sebagai jembatan |
| CashierClient, ConcurrencyTest, MiddlewareBenchmark | Java RMI | 1099 | Remote call langsung ke `TransactionService` |

**Penting:** REST dan RMI memanggil **logic bisnis yang sama** di `TransactionServer` (mis. `scanRFID()`, `cekStok()`, `reservasiBarang()`).

### 1.4 Diagram alur scan (web)

```mermaid
sequenceDiagram
    participant U as Operator / Kasir
    participant W as Web Dashboard
    participant H as REST :8080
    participant S as TransactionServer

    U->>W: Klik SCAN RFID
    W->>H: POST /api/scan {rfidTag, kasirId}
    H->>S: scanRFID(rfid, kasir)
    Note over S: synchronized(lock) per barang
    S-->>H: SUKSES / GAGAL + stokTerbaru
    H-->>W: JSON response
    W-->>U: Update stok + log terminal
```

---

## 2. Mutex & Penjaminan Stok Tidak Minus

### 2.1 Masalah race condition

Jika **10 kasir** memindai **barang yang sama** bersamaan tanpa sinkronisasi, bisa terjadi:

1. Kasir A dan B sama-sama membaca stok = 1.
2. Keduanya menganggap transaksi valid.
3. Keduanya mengurangi stok → stok menjadi **-1** (tidak boleh).

### 2.2 Solusi di server

1. **`ConcurrentHashMap<String, Object> lockPerBarang`** — satu objek lock per `rfidTag`.
2. **`synchronized (lock)`** di `scanRFID()` — hanya **satu thread** yang boleh mengubah stok barang tersebut pada satu waktu.
3. **`Barang.kurangiStok()`** — dicek `tersedia()` sebelum stok dikurangi.

Cuplikan logika (server):

```java
Object lock = lockPerBarang.get(rfidTag);
synchronized (lock) {
    if (!barang.tersedia()) {
        return "GAGAL: Stok ... sudah habis";
    }
    barang.kurangiStok();
    return "SUKSES: ...";
}
```

### 2.3 Mengapa stok tidak minus?

| Langkah | Penjelasan |
|---------|------------|
| Masuk critical section | Thread lain yang scan barang **sama** menunggu di `synchronized` |
| Cek `tersedia()` | Jika stok sudah 0, transaksi **ditolak** tanpa mengurangi |
| Kurangi stok | Hanya satu thread yang berhasil per unit stok tersisa |
| Keluar lock | Thread berikutnya melihat stok terbaru (0) → gagal |

**Hasil pengujian:** `ConcurrencyTest` skenario 1 (10 kasir → RF-002, stok 3) mencetak `✓ PASS: Stok tidak minus!`

### 2.4 Indikator `MUTEX_LOCKED` di web

Badge di header kolom **STOK SOUVENIR**:

| Tampilan | Arti |
|----------|------|
| **MUTEX_ACTIVE** | Server memakai `synchronized` per barang; belum ada reservasi (RSV) aktif |
| **MUTEX_LOCKED · N RSV** | Ada **N** barang sedang direservasi; kasir lain tidak bisa scan/RSV untuk RFID tersebut |

Ini **bukan** sekadar dekorasi — jumlah **RSV** mengikuti data `GET /api/reservasi` dari server.

### 2.5 Notifikasi (ikon lonceng)

Klik **lonceng** di header untuk panel notifikasi:

| Jenis | Pemicu |
|-------|--------|
| Stok menipis | Stok &lt; 20% dari kapasitas |
| Stok habis | Stok = 0 |
| Reservasi | RSV baru / BATAL (lock dilepas) |
| Server | Online / offline |
| Transaksi gagal | Scan/reservasi gagal (ringkasan 5 terakhir di atas daftar) |

Badge merah = jumlah notifikasi belum dibaca.

### 2.6 Multithreading lain

- HTTP server: `Executors.newCachedThreadPool()` — banyak request REST paralel.
- `ConcurrentHashMap` untuk `stokBarang` dan `reservasi`.
- `ConcurrencyTest`: `ExecutorService` + `CountDownLatch` untuk melepas 10 kasir bersamaan.

---

## 3. Reservasi Barang

### 3.1 Konsep

**Reservasi** mengunci barang untuk satu `kasirId` sebelum transaksi selesai (misal pelanggan mengambil barang ke kasir). Kasir lain tidak bisa reservasi RFID yang sama sampai dibatalkan atau selesai.

### 3.2 API RMI (`TransactionService`)

| Method | Parameter | Return | Deskripsi |
|--------|-----------|--------|-----------|
| `reservasiBarang` | `rfidTag`, `kasirId` | `boolean` | `true` jika berhasil lock; `false` jika habis atau sudah direservasi |
| `batalReservasi` | `rfidTag`, `kasirId` | `void` | Hapus lock jika pemilik reservasi cocok |

### 3.3 API REST (demo dari browser/Postman)

| Method | Endpoint | Body JSON |
|--------|----------|-----------|
| POST | `/api/reservasi` | `{"rfidTag":"RF-003","kasirId":"KASIR-1"}` |
| POST | `/api/batal-reservasi` | `{"rfidTag":"RF-003","kasirId":"KASIR-1"}` |

### 3.4 Demo singkat

**A. Via Web Dashboard**

1. Jalankan `start-server.bat` + `start-web.bat`.
2. Pada baris kasir, pilih RFID → klik **RSV** (reservasi).
3. Kartu stok menampilkan badge hitam **LOCK: KASIR-x**.
4. Kasir lain pilih RFID yang sama → **RSV** dan **SCAN RFID** nonaktif / status **LOCKED: KASIR-1**.
5. KASIR-1 **SCAN RFID** → sukses, stok turun, reservasi otomatis lepas.
6. Atau KASIR-1 **BATAL** → badge hilang, kasir lain bisa RSV lagi.

**B. Via CLI (RMI langsung)**

1. Jalankan `start-server.bat`.
2. Jalankan `start-kasir.bat` (KASIR-1).
3. Menu **[4] Reservasi barang** → input `RF-003` → harus muncul `Reservasi OK`.
4. Buka terminal kedua: `start-kasir.bat` dengan argumen `KASIR-2` (atau jalankan ulang dengan ID lain jika batch mendukung).
5. KASIR-2 coba reservasi `RF-003` → **GAGAL** (sudah dikunci KASIR-1).
6. KASIR-1 menu **[5] Batalkan reservasi** → `RF-003`.
7. KASIR-2 coba reservasi lagi → **OK**.

**C. Via REST (curl / Postman)**

```bash
curl -X POST http://localhost:8080/api/reservasi -H "Content-Type: application/json" -d "{\"rfidTag\":\"RF-003\",\"kasirId\":\"KASIR-1\"}"
curl -X POST http://localhost:8080/api/reservasi -H "Content-Type: application/json" -d "{\"rfidTag\":\"RF-003\",\"kasirId\":\"KASIR-2\"}"
curl -X POST http://localhost:8080/api/batal-reservasi -H "Content-Type: application/json" -d "{\"rfidTag\":\"RF-003\",\"kasirId\":\"KASIR-1\"}"
```

> **Catatan laporan:** Flow transaksi utama (`scanRFID`) tidak wajib melalui reservasi; reservasi adalah fitur **lock tambahan** sesuai spesifikasi ticketing.

---

## 4. Tabel & Bukti Hasil Pengujian

Tempatkan screenshot di:

```
docs/laporan/screenshots/
  01-web-scan-sukses.png
  02-web-stok-habis.png
  03-web-server-offline.png
  04-web-concurrency.png
  05-cli-concurrency-test.png
  06-cli-middleware-benchmark.png
```

### 4.1 Functional — Scan barang, stok berkurang

| No | Langkah | Hasil yang diharapkan | Bukti | Status |
|----|---------|----------------------|-------|--------|
| F1 | Pilih barang stok > 0, klik **SCAN RFID** | Stok -1, log SUCCESS | `01-web-scan-sukses.png` | ☐ Lulus |
| F2 | Counter **SUKSES** bertambah | Sesuai | (screenshot yang sama) | ☐ Lulus |

**Cara uji:** `start-server.bat` + `start-web.bat` → Dashboard → SCAN RFID.

---

### 4.2 Functional — Barang habis, transaksi gagal

| No | Langkah | Hasil yang diharapkan | Bukti | Status |
|----|---------|----------------------|-------|--------|
| F3 | Scan sampai stok = 0 | Stok menampilkan 0 | `02-web-stok-habis.png` | ☐ Lulus |
| F4 | Scan sekali lagi | Status `FAILED: Out of stock`, log FAILED | (screenshot yang sama) | ☐ Lulus |

**Barang disarankan:** RF-003 (stok awal 2) agar cepat.

---

### 4.3 Concurrency — 10 kasir, stok tidak minus

| No | Alat | Langkah | Hasil yang diharapkan | Bukti | Status |
|----|------|---------|----------------------|-------|--------|
| C1 | Web | Semua kasir pilih RFID sama (mis. RF-002), **CONCURRENCY TEST [ALL]** | Banyak SUCCESS/FAILED; stok ≥ 0 | `04-web-concurrency.png` | ☐ Lulus |
| C2 | CLI | `start-concurrency-test.bat` Skenario 1 | 3 sukses, 7 gagal (stok 3); `✓ PASS: Stok tidak minus!` | `05-cli-concurrency-test.png` | ☐ Lulus |

**Contoh output CLI (tempel setelah dijalankan):**

```
--- SKENARIO 1: 10 Kasir scan RF-002 (Stok: 3) bersamaan ---
...
[Skenario 1] HASIL: Sukses=3 | Gagal=7 | Durasi=... ms
Verifikasi stok akhir RF-002: 0
✓ PASS: Stok tidak minus!
```

---

### 4.4 Reliability — Server dimatikan

| No | Langkah | Hasil yang diharapkan | Bukti | Status |
|----|---------|----------------------|-------|--------|
| R1 | Stop server (Ctrl+C) | Banner merah, **JAVA SERVER: OFFLINE** | `03-web-server-offline.png` | ☐ Lulus |
| R2 | Klik SCAN RFID | `FAILED: Server offline`, log ERROR | (screenshot yang sama) | ☐ Lulus |
| R3 | Nyalakan server lagi | ONLINE, data termuat | (opsional) | ☐ Lulus |

---

### 4.5 Middleware Analysis — RMI vs REST

| No | Alat | Langkah | Bukti | Status |
|----|------|---------|-------|--------|
| M1 | CLI | `start-benchmark.bat` (server hidup) | `06-cli-middleware-benchmark.png` | ☐ Lulus |

**Tabel hasil (isi angka dari output `MiddlewareBenchmark`):**

#### Benchmark 1: `cekStok` (100 request)

| Middleware | Avg (ms) | Min (ms) | Max (ms) | Throughput |
|------------|----------|----------|----------|------------|
| RMI | _____ | _____ | _____ | _____ req/s |
| REST | _____ | _____ | _____ | _____ req/s |

**Selisih:** REST − RMI = _____ ms → (RMI / REST lebih cepat)

#### Benchmark 2: `scanRFID` (sesuai stok tersedia)

| Middleware | Avg (ms) | Min (ms) | Max (ms) |
|------------|----------|----------|----------|
| RMI | _____ | _____ | _____ |
| REST | _____ | _____ | _____ |

**Kesimpulan singkat (contoh narasi):**

> Pada pengujian localhost dengan N request sequential, jalur **RMI** cenderung lebih cepat karena tidak melalui parsing HTTP/JSON. Jalur **REST** menambah overhead middleware namun diperlukan agar client berbasis web (browser) dapat mengakses server. Keduanya memanggil method yang sama di `TransactionServer`.

---

## 5. Ringkasan Kesesuaian Spesifikasi Tugas

| Aspek | Status |
|-------|--------|
| Client RFID / kasir + remote object server | ✓ |
| Scan, validasi stok, update stok, multi-kasir | ✓ |
| Reservasi (`reservasiBarang` / `batalReservasi`) | ✓ (Web RSV/BATAL + RMI + REST + CLI) |
| Java RMI, multithread, client-server | ✓ |
| Skenario functional / concurrency / reliability | ✓ (bukti: tabel §4) |
| Perbandingan RMI vs REST | ✓ (`start-benchmark.bat`) |

---

## 6. Perintah Cepat (lampiran)

```bat
start-server.bat
start-web.bat
start-kasir.bat
start-concurrency-test.bat
start-benchmark.bat
```

---

*Kelompok 1 (31, 41, 51) — Smart Souvenir Distributed RFID Transaction System*
