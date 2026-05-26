# Smart Souvenir — Distributed RFID Transaction System
## Kelompok 1 (31, 41, 51) | Mata Kuliah Sistem Terdistribusi

**Dokumentasi laporan (arsitektur, mutex, reservasi, tabel uji):** lihat **[DOKUMENTASI_LAPORAN.md](./DOKUMENTASI_LAPORAN.md)**  
**Folder screenshot:** [docs/laporan/screenshots/](./docs/laporan/screenshots/)

---

## Struktur Project

```
smart-souvenir-rmi/
├── java/                          ← Source code Java
│   ├── common/
│   │   ├── TransactionService.java   ← Interface RMI
│   │   └── Barang.java               ← Model data barang
│   ├── server/
│   │   └── TransactionServer.java    ← RMI Server + HTTP REST API
│   └── client/
│       ├── CashierClient.java        ← Simulasi kasir CLI
│       ├── ConcurrencyTest.java      ← Test 10 kasir bersamaan
│       └── MiddlewareBenchmark.java  ← Bandingkan latency RMI vs REST
│
├── web/                           ← Web Dashboard (React + Vite)
│   ├── src/
│   │   ├── App.tsx                   ← Komponen utama UI
│   │   └── types.ts                  ← TypeScript types
│   ├── package.json
│   └── vite.config.ts                ← Proxy /api → Java :8080
│
├── out/                           ← Hasil compile Java (.class files)
│
├── start-server.bat               ← Compile + jalankan Java server
├── start-web.bat                  ← Jalankan Web Dashboard
├── start-kasir.bat                ← Jalankan Kasir CLI
├── start-concurrency-test.bat     ← Jalankan Concurrency Test
├── start-benchmark.bat            ← Benchmark RMI vs REST
└── README.md
```

---

## Cara Menjalankan

### Langkah 1 — Jalankan Java Server
Klik dua kali **`start-server.bat`** atau jalankan di terminal:
```
start-server.bat
```
Output yang muncul:
```
Java RMI Server  : localhost:1099
HTTP REST API    : http://localhost:8080
  GET  /api/barang
  POST /api/scan
  POST /api/refill
  POST /api/reservasi
  POST /api/batal-reservasi
  GET  /api/stok?rfid=...
  GET  /api/health
```

### Langkah 2 — Jalankan Web Dashboard
Klik dua kali **`start-web.bat`** (terminal baru), lalu buka:
```
http://localhost:3000
```
Dashboard akan otomatis terhubung ke Java server.

### (Opsional) Jalankan Kasir CLI
```
start-kasir.bat
```

### (Opsional) Jalankan Concurrency Test
```
start-concurrency-test.bat
```

### (Opsional) Benchmark Middleware — RMI vs REST
```
start-benchmark.bat
```
atau dengan parameter:
```
start-benchmark.bat 100 RF-001
```
Server harus sudah jalan. Output berupa tabel latency (avg/min/max) untuk:
- **cekStok** — stok tidak berubah (100 request default)
- **scanRFID** — transaksi nyata (dibatasi stok tersedia; restart server untuk ulang dari stok awal)

---

## Arsitektur Sistem

```
[Browser :3000]
     │  fetch /api/*
     ▼
[Vite Dev Server]  ──proxy /api──▶  [Java HTTP Server :8080]
                                            │
                                            ▼
                                    [TransactionServer RMI :1099]
                                            │
                                    ┌───────┴────────┐
                                    │  Stok Barang   │
                                    │  Mutex/Lock    │
                                    └────────────────┘

[CashierClient CLI] ──RMI──▶ [TransactionServer :1099]
[ConcurrencyTest]   ──RMI──▶ [TransactionServer :1099]
```

---

## Teknologi

| Komponen | Teknologi |
|----------|-----------|
| Backend  | Java RMI, Java HttpServer (built-in) |
| Concurrency | synchronized block, ConcurrentHashMap |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS |
| Komunikasi | HTTP REST API (JSON) |

---

## API Endpoints

| Method | Endpoint | Deskripsi |
|--------|----------|-----------|
| GET | `/api/health` | Status server |
| GET | `/api/barang` | Daftar semua barang + stok |
| POST | `/api/scan` | Scan RFID, kurangi stok |
| POST | `/api/refill` | Tambah stok barang |
| POST | `/api/reservasi` | Reservasi / lock barang untuk kasir |
| POST | `/api/batal-reservasi` | Batalkan reservasi |
| GET | `/api/stok?rfid=RF-001` | Cek stok satu barang |

### Contoh request `/api/scan`:
```json
POST /api/scan
{ "rfidTag": "RF-001", "kasirId": "KASIR-1" }
```

### Contoh request `/api/refill`:
```json
POST /api/refill
{ "rfidTag": "RF-001", "jumlah": 10 }
```

### Contoh request `/api/reservasi`:
```json
POST /api/reservasi
{ "rfidTag": "RF-003", "kasirId": "KASIR-1" }
```

---

## Data Barang

| RFID Tag | Nama Barang | Stok Awal | Harga |
|----------|-------------|-----------|-------|
| RF-001 | Batik Tulis | 5 | Rp 250.000 |
| RF-002 | Keramik Gerabah | 3 | Rp 150.000 |
| RF-003 | Wayang Kulit | 2 | Rp 500.000 |
| RF-004 | Kaos Souvenir | 8 | Rp 75.000 |
| RF-005 | Miniatur Candi | 4 | Rp 200.000 |
