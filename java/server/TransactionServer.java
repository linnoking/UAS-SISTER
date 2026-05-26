package server;

import common.Barang;
import common.TransactionService;

import com.sun.net.httpserver.HttpServer;
import com.sun.net.httpserver.HttpExchange;

import java.io.*;
import java.net.InetSocketAddress;
import java.rmi.RemoteException;
import java.rmi.registry.LocateRegistry;
import java.rmi.registry.Registry;
import java.rmi.server.UnicastRemoteObject;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;

/**
 * Transaction Server - Remote Object (RMI Server)
 *
 * Fitur:
 * - Multithread: bisa handle banyak kasir bersamaan
 * - Mutex per barang: stok tidak bisa minus (pakai synchronized)
 * - Reservasi system: lock stok sementara saat transaksi
 * - Logging semua aktivitas
 */
public class TransactionServer extends UnicastRemoteObject implements TransactionService {

    private static final long serialVersionUID = 1L;

    // Database stok barang (thread-safe)
    private final Map<String, Barang> stokBarang = new ConcurrentHashMap<>();

    // Tracking reservasi: rfidTag -> kasirId
    private final Map<String, String> reservasi = new ConcurrentHashMap<>();

    // Lock per barang agar tidak ada race condition
    private final Map<String, Object> lockPerBarang = new ConcurrentHashMap<>();

    public TransactionServer() throws RemoteException {
        super();
        inisialisasiData();
        System.out.println("=== Smart Souvenir Transaction Server ===");
        System.out.println("Server siap menerima koneksi RMI...\n");
    }

    private void inisialisasiData() {
        // Data barang souvenir dengan RFID tag
        tambahBarang(new Barang("RF-001", "Batik Tulis",      5,  250000));
        tambahBarang(new Barang("RF-002", "Keramik Gerabah",  3,  150000));
        tambahBarang(new Barang("RF-003", "Wayang Kulit",     2,  500000));
        tambahBarang(new Barang("RF-004", "Kaos Souvenir",    8,   75000));
        tambahBarang(new Barang("RF-005", "Miniatur Candi",   4,  200000));

        System.out.println("Data barang berhasil dimuat:");
        stokBarang.values().forEach(b -> System.out.println("  " + b));
        System.out.println();
    }

    private void tambahBarang(Barang b) {
        stokBarang.put(b.getRfidTag(), b);
        lockPerBarang.put(b.getRfidTag(), new Object()); // 1 lock per barang
    }

    // =========================================================
    // IMPLEMENTASI METHOD RMI
    // =========================================================

    /**
     * Method utama: scan RFID dan proses transaksi
     * Synchronized per barang agar 10 kasir scan bersamaan tidak bentrok
     */
    @Override
    public String scanRFID(String rfidTag, String kasirId) throws RemoteException {
        log(kasirId, "scanRFID(" + rfidTag + ") diterima");

        Barang barang = stokBarang.get(rfidTag);
        if (barang == null) {
            log(kasirId, "ERROR - RFID tidak dikenal: " + rfidTag);
            return "ERROR: Barang tidak ditemukan (RFID: " + rfidTag + ")";
        }

        // Lock per barang - hanya 1 kasir yang bisa modifikasi stok barang ini
        Object lock = lockPerBarang.get(rfidTag);
        synchronized (lock) {
            String pemilikReservasi = reservasi.get(rfidTag);
            if (pemilikReservasi != null && !pemilikReservasi.equals(kasirId)) {
                log(kasirId, "GAGAL - " + rfidTag + " direservasi " + pemilikReservasi);
                return "GAGAL: Barang direservasi oleh " + pemilikReservasi + " — scan ditolak";
            }

            if (!barang.tersedia()) {
                log(kasirId, "GAGAL - Stok " + barang.getNama() + " habis");
                return "GAGAL: Stok " + barang.getNama() + " sudah habis";
            }

            // Kurangi stok
            barang.kurangiStok();

            // Selesai transaksi → lepas reservasi milik kasir ini
            if (kasirId.equals(pemilikReservasi)) {
                reservasi.remove(rfidTag);
            }
            String hasil = String.format(
                "SUKSES: %s terjual (Rp%.0f) | Sisa stok: %d",
                barang.getNama(), barang.getHarga(), barang.getStok()
            );
            log(kasirId, hasil);

            if (barang.getStok() == 0) {
                log("SYSTEM", "⚠ PERINGATAN: Stok " + barang.getNama() + " habis!");
            }

            return hasil;
        }
    }

    /**
     * Cek stok barang (tanpa modifikasi)
     */
    @Override
    public int cekStok(String rfidTag) throws RemoteException {
        Barang barang = stokBarang.get(rfidTag);
        if (barang == null) return -1;
        return barang.getStok();
    }

    /**
     * Ambil daftar semua barang beserta stok
     */
    @Override
    public List<String> getDaftarBarang() throws RemoteException {
        List<String> daftar = new ArrayList<>();
        stokBarang.values().forEach(b -> daftar.add(b.toString()));
        return daftar;
    }

    /**
     * Reservasi barang: lock stok sementara sebelum bayar
     */
    @Override
    public boolean reservasiBarang(String rfidTag, String kasirId) throws RemoteException {
        Object lock = lockPerBarang.get(rfidTag);
        if (lock == null) return false;

        synchronized (lock) {
            // Sudah direservasi: hanya pemilik yang boleh; kasir lain ditolak
            if (reservasi.containsKey(rfidTag)) {
                String pemilik = reservasi.get(rfidTag);
                if (pemilik.equals(kasirId)) {
                    return true;
                }
                log(kasirId, "Reservasi GAGAL - " + rfidTag + " sudah direservasi " + pemilik);
                return false;
            }

            Barang barang = stokBarang.get(rfidTag);
            if (!barang.tersedia()) return false;

            reservasi.put(rfidTag, kasirId);
            log(kasirId, "Reservasi OK - " + barang.getNama());
            return true;
        }
    }

    /**
     * Batalkan reservasi (misal transaksi batal)
     */
    @Override
    public void batalReservasi(String rfidTag, String kasirId) throws RemoteException {
        Object lock = lockPerBarang.get(rfidTag);
        if (lock == null) return;

        synchronized (lock) {
            if (kasirId.equals(reservasi.get(rfidTag))) {
                reservasi.remove(rfidTag);
                log(kasirId, "Reservasi dibatalkan - " + rfidTag);
            }
        }
    }

    // =========================================================
    // HELPER
    // =========================================================

    private void log(String kasirId, String pesan) {
        String waktu = new java.text.SimpleDateFormat("HH:mm:ss.SSS").format(new Date());
        System.out.printf("[%s] [Thread: %-25s] [%s] %s%n",
            waktu,
            Thread.currentThread().getName(),
            kasirId,
            pesan
        );
    }

    // =========================================================
    // HTTP REST API - untuk integrasi dengan Web Frontend
    // =========================================================

    /**
     * Tambahkan header CORS agar React (Vite dev server) bisa akses
     */
    private static void addCorsHeaders(HttpExchange exchange) {
        exchange.getResponseHeaders().add("Access-Control-Allow-Origin", "*");
        exchange.getResponseHeaders().add("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        exchange.getResponseHeaders().add("Access-Control-Allow-Headers", "Content-Type");
        exchange.getResponseHeaders().add("Content-Type", "application/json; charset=UTF-8");
    }

    /**
     * Kirim response JSON
     */
    private static void sendJson(HttpExchange exchange, int status, String json) throws IOException {
        byte[] bytes = json.getBytes("UTF-8");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(bytes);
        }
    }

    /**
     * Baca request body sebagai String
     */
    private static String readBody(HttpExchange exchange) throws IOException {
        try (InputStream is = exchange.getRequestBody();
             BufferedReader br = new BufferedReader(new InputStreamReader(is, "UTF-8"))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            return sb.toString();
        }
    }

    /**
     * Escape string untuk JSON sederhana
     */
    private static String escapeJson(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    /**
     * Jalankan HTTP Server di port 8080
     */
    private void startHttpServer() throws IOException {
        HttpServer httpServer = HttpServer.create(new InetSocketAddress(8080), 0);

        // GET /api/barang — daftar semua barang
        httpServer.createContext("/api/barang", exchange -> {
            addCorsHeaders(exchange);
            if ("OPTIONS".equals(exchange.getRequestMethod())) {
                exchange.sendResponseHeaders(204, -1);
                return;
            }
            try {
                StringBuilder sb = new StringBuilder("[");
                boolean first = true;
                for (Barang b : stokBarang.values()) {
                    if (!first) sb.append(",");
                    first = false;
                    sb.append(String.format(
                        "{\"rfidTag\":\"%s\",\"nama\":\"%s\",\"stok\":%d,\"harga\":%.0f}",
                        escapeJson(b.getRfidTag()),
                        escapeJson(b.getNama()),
                        b.getStok(),
                        b.getHarga()
                    ));
                }
                sb.append("]");
                sendJson(exchange, 200, sb.toString());
            } catch (Exception e) {
                sendJson(exchange, 500, "{\"error\":\"" + escapeJson(e.getMessage()) + "\"}");
            }
        });

        // POST /api/scan — scan RFID, body: {"rfidTag":"RF-001","kasirId":"KASIR-1"}
        httpServer.createContext("/api/scan", exchange -> {
            addCorsHeaders(exchange);
            if ("OPTIONS".equals(exchange.getRequestMethod())) {
                exchange.sendResponseHeaders(204, -1);
                return;
            }
            try {
                String body = readBody(exchange);
                // Parse JSON sederhana (tanpa library eksternal)
                String rfidTag = extractJsonString(body, "rfidTag");
                String kasirId = extractJsonString(body, "kasirId");

                if (rfidTag == null || kasirId == null) {
                    sendJson(exchange, 400, "{\"error\":\"rfidTag dan kasirId wajib diisi\"}");
                    return;
                }

                String hasil = scanRFID(rfidTag, kasirId);
                boolean sukses = hasil.startsWith("SUKSES");

                // Ambil data barang terbaru setelah transaksi
                Barang b = stokBarang.get(rfidTag);
                int stokTerbaru = (b != null) ? b.getStok() : -1;

                String json = String.format(
                    "{\"sukses\":%b,\"pesan\":\"%s\",\"stokTerbaru\":%d}",
                    sukses, escapeJson(hasil), stokTerbaru
                );
                sendJson(exchange, 200, json);
            } catch (Exception e) {
                sendJson(exchange, 500, "{\"error\":\"" + escapeJson(e.getMessage()) + "\"}");
            }
        });

        // GET /api/stok?rfid=RF-001 — cek stok satu barang
        httpServer.createContext("/api/stok", exchange -> {
            addCorsHeaders(exchange);
            if ("OPTIONS".equals(exchange.getRequestMethod())) {
                exchange.sendResponseHeaders(204, -1);
                return;
            }
            try {
                String query = exchange.getRequestURI().getQuery();
                String rfid = null;
                if (query != null) {
                    for (String param : query.split("&")) {
                        String[] kv = param.split("=", 2);
                        if (kv.length == 2 && "rfid".equals(kv[0])) {
                            rfid = kv[1];
                        }
                    }
                }
                if (rfid == null) {
                    sendJson(exchange, 400, "{\"error\":\"Parameter rfid wajib diisi\"}");
                    return;
                }
                int stok = cekStok(rfid);
                sendJson(exchange, 200, "{\"rfidTag\":\"" + escapeJson(rfid) + "\",\"stok\":" + stok + "}");
            } catch (Exception e) {
                sendJson(exchange, 500, "{\"error\":\"" + escapeJson(e.getMessage()) + "\"}");
            }
        });

        // POST /api/refill — tambah stok barang
        // body: {"rfidTag":"RF-001","jumlah":5}
        httpServer.createContext("/api/refill", exchange -> {
            addCorsHeaders(exchange);
            if ("OPTIONS".equals(exchange.getRequestMethod())) {
                exchange.sendResponseHeaders(204, -1);
                return;
            }
            try {
                String body = readBody(exchange);
                String rfidTag = extractJsonString(body, "rfidTag");
                String jumlahStr = extractJsonNumber(body, "jumlah");

                if (rfidTag == null || jumlahStr == null) {
                    sendJson(exchange, 400, "{\"error\":\"rfidTag dan jumlah wajib diisi\"}");
                    return;
                }

                int jumlah = Integer.parseInt(jumlahStr);
                if (jumlah <= 0 || jumlah > 100) {
                    sendJson(exchange, 400, "{\"error\":\"jumlah harus antara 1-100\"}");
                    return;
                }

                Barang b = stokBarang.get(rfidTag);
                if (b == null) {
                    sendJson(exchange, 404, "{\"error\":\"Barang tidak ditemukan\"}");
                    return;
                }

                Object lock = lockPerBarang.get(rfidTag);
                synchronized (lock) {
                    b.tambahStok(jumlah);
                }

                log("REFILL", "Stok " + b.getNama() + " ditambah " + jumlah + " → total: " + b.getStok());

                String json = String.format(
                    "{\"sukses\":true,\"rfidTag\":\"%s\",\"nama\":\"%s\",\"stokBaru\":%d}",
                    escapeJson(b.getRfidTag()), escapeJson(b.getNama()), b.getStok()
                );
                sendJson(exchange, 200, json);
            } catch (NumberFormatException e) {
                sendJson(exchange, 400, "{\"error\":\"jumlah harus berupa angka\"}");
            } catch (Exception e) {
                sendJson(exchange, 500, "{\"error\":\"" + escapeJson(e.getMessage()) + "\"}");
            }
        });

        // GET /api/reservasi — daftar reservasi aktif | POST — lock barang
        httpServer.createContext("/api/reservasi", exchange -> {
            addCorsHeaders(exchange);
            if ("OPTIONS".equals(exchange.getRequestMethod())) {
                exchange.sendResponseHeaders(204, -1);
                return;
            }
            try {
                if ("GET".equals(exchange.getRequestMethod())) {
                    StringBuilder sb = new StringBuilder("{\"reservasi\":[");
                    boolean first = true;
                    for (Map.Entry<String, String> e : reservasi.entrySet()) {
                        if (!first) sb.append(",");
                        first = false;
                        sb.append(String.format(
                            "{\"rfidTag\":\"%s\",\"kasirId\":\"%s\"}",
                            escapeJson(e.getKey()),
                            escapeJson(e.getValue())
                        ));
                    }
                    sb.append("]}");
                    sendJson(exchange, 200, sb.toString());
                    return;
                }

                if (!"POST".equals(exchange.getRequestMethod())) {
                    sendJson(exchange, 405, "{\"error\":\"Method not allowed\"}");
                    return;
                }

                String body = readBody(exchange);
                String rfidTag = extractJsonString(body, "rfidTag");
                String kasirId = extractJsonString(body, "kasirId");

                if (rfidTag == null || kasirId == null) {
                    sendJson(exchange, 400, "{\"error\":\"rfidTag dan kasirId wajib diisi\"}");
                    return;
                }

                boolean ok = reservasiBarang(rfidTag, kasirId);
                String json = String.format(
                    "{\"sukses\":%b,\"rfidTag\":\"%s\",\"kasirId\":\"%s\",\"pesan\":\"%s\"}",
                    ok,
                    escapeJson(rfidTag),
                    escapeJson(kasirId),
                    ok ? "Reservasi berhasil — barang dikunci untuk kasir ini"
                         : "Reservasi gagal — stok habis atau sudah direservasi kasir lain"
                );
                sendJson(exchange, ok ? 200 : 409, json);
            } catch (Exception e) {
                sendJson(exchange, 500, "{\"error\":\"" + escapeJson(e.getMessage()) + "\"}");
            }
        });

        // POST /api/batal-reservasi — body: {"rfidTag":"RF-001","kasirId":"KASIR-1"}
        httpServer.createContext("/api/batal-reservasi", exchange -> {
            addCorsHeaders(exchange);
            if ("OPTIONS".equals(exchange.getRequestMethod())) {
                exchange.sendResponseHeaders(204, -1);
                return;
            }
            try {
                String body = readBody(exchange);
                String rfidTag = extractJsonString(body, "rfidTag");
                String kasirId = extractJsonString(body, "kasirId");

                if (rfidTag == null || kasirId == null) {
                    sendJson(exchange, 400, "{\"error\":\"rfidTag dan kasirId wajib diisi\"}");
                    return;
                }

                batalReservasi(rfidTag, kasirId);
                sendJson(exchange, 200,
                    "{\"sukses\":true,\"rfidTag\":\"" + escapeJson(rfidTag) + "\",\"pesan\":\"Reservasi dibatalkan\"}");
            } catch (Exception e) {
                sendJson(exchange, 500, "{\"error\":\"" + escapeJson(e.getMessage()) + "\"}");
            }
        });

        // GET /api/health — status server
        httpServer.createContext("/api/health", exchange -> {
            addCorsHeaders(exchange);
            if ("OPTIONS".equals(exchange.getRequestMethod())) {
                exchange.sendResponseHeaders(204, -1);
                return;
            }
            sendJson(exchange, 200, "{\"status\":\"online\",\"server\":\"Smart Souvenir RMI\"}");
        });

        httpServer.setExecutor(Executors.newCachedThreadPool());
        httpServer.start();
        System.out.println("HTTP REST API aktif di http://localhost:8080");
        System.out.println("  GET  /api/barang          — daftar semua barang");
        System.out.println("  POST /api/scan            — scan RFID (body JSON)");
        System.out.println("  POST /api/refill          — tambah stok barang (body JSON)");
        System.out.println("  GET  /api/stok?rfid=...   — cek stok barang");
        System.out.println("  GET  /api/reservasi       — daftar reservasi aktif");
        System.out.println("  POST /api/reservasi       — reservasi barang (body JSON)");
        System.out.println("  POST /api/batal-reservasi — batalkan reservasi (body JSON)");
        System.out.println("  GET  /api/health          — status server\n");
    }

    /**
     * Ekstrak nilai number dari JSON sederhana tanpa library eksternal
     * Contoh: extractJsonNumber("{\"jumlah\":5}", "jumlah") → "5"
     */
    private static String extractJsonNumber(String json, String key) {
        String search = "\"" + key + "\"";
        int idx = json.indexOf(search);
        if (idx < 0) return null;
        int colon = json.indexOf(':', idx + search.length());
        if (colon < 0) return null;
        // skip whitespace
        int start = colon + 1;
        while (start < json.length() && Character.isWhitespace(json.charAt(start))) start++;
        if (start >= json.length()) return null;
        int end = start;
        while (end < json.length() && (Character.isDigit(json.charAt(end)) || json.charAt(end) == '-')) end++;
        if (end == start) return null;
        return json.substring(start, end);
    }

    /**
     * Ekstrak nilai string dari JSON sederhana tanpa library eksternal
     * Contoh: extractJsonString("{\"rfidTag\":\"RF-001\"}", "rfidTag") → "RF-001"
     */
    private static String extractJsonString(String json, String key) {
        String search = "\"" + key + "\"";
        int idx = json.indexOf(search);
        if (idx < 0) return null;
        int colon = json.indexOf(':', idx + search.length());
        if (colon < 0) return null;
        int start = json.indexOf('"', colon + 1);
        if (start < 0) return null;
        int end = json.indexOf('"', start + 1);
        if (end < 0) return null;
        return json.substring(start + 1, end);
    }

    // =========================================================
    // MAIN - Jalankan RMI Server + HTTP Server
    // =========================================================

    public static void main(String[] args) {
        try {
            // Buat registry RMI di port 1099 (default)
            Registry registry = LocateRegistry.createRegistry(1099);

            // Buat instance server
            TransactionServer server = new TransactionServer();

            // Daftarkan ke registry dengan nama "TransactionService"
            registry.rebind("TransactionService", server);

            System.out.println("RMI Registry aktif di port 1099");
            System.out.println("Nama binding: TransactionService");

            // Jalankan HTTP REST API untuk integrasi web frontend
            server.startHttpServer();

            System.out.println("Server siap! Tekan Ctrl+C untuk stop.\n");

        } catch (Exception e) {
            System.err.println("Server error: " + e.getMessage());
            e.printStackTrace();
        }
    }
}
