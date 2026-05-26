package client;

import common.TransactionService;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.rmi.registry.LocateRegistry;
import java.rmi.registry.Registry;
import java.util.Arrays;

/**
 * Benchmark perbandingan performa middleware RMI vs REST.
 *
 * Mengukur latency round-trip ke operasi yang sama di server:
 * - cekStok  : GET /api/stok  vs  RMI cekStok()   (stok tidak berubah)
 * - scanRFID : POST /api/scan vs  RMI scanRFID()  (stok berkurang; N dibatasi stok tersedia)
 *
 * Cara jalankan (server harus ONLINE):
 *   java -cp out client.MiddlewareBenchmark
 *   java -cp out client.MiddlewareBenchmark 100 RF-002
 */
public class MiddlewareBenchmark {

    private static final String RMI_HOST = "localhost";
    private static final int RMI_PORT = 1099;
    private static final String REST_BASE = "http://localhost:8080";
    private static final String DEFAULT_RFID = "RF-001";
    private static final int DEFAULT_ITERATIONS = 100;
    private static final int WARMUP = 10;

    private static TransactionService rmiService;

    public static void main(String[] args) throws Exception {
        int iterations = DEFAULT_ITERATIONS;
        String rfid = DEFAULT_RFID;

        if (args.length >= 1) {
            iterations = Integer.parseInt(args[0]);
            if (iterations < 1) {
                throw new IllegalArgumentException("Jumlah iterasi minimal 1");
            }
        }
        if (args.length >= 2) {
            rfid = args[1];
        }

        System.out.println("============================================================");
        System.out.println("  Smart Souvenir — Middleware Benchmark (RMI vs REST)");
        System.out.println("============================================================");
        System.out.printf("  Host REST : %s%n", REST_BASE);
        System.out.printf("  Host RMI  : %s:%d / TransactionService%n", RMI_HOST, RMI_PORT);
        System.out.printf("  RFID      : %s%n", rfid);
        System.out.printf("  Iterasi   : %d (+ warmup %d per jalur)%n%n", iterations, WARMUP);

        connectRmi();
        verifyRestHealth();

        // --- 1. cekStok (read-only, aman diulang) ---
        System.out.println("--- BENCHMARK 1: cekStok (stok tidak berubah) ---");
        System.out.println("Operasi server sama; REST = HTTP GET + JSON, RMI = remote call langsung.\n");

        warmupCekStok(rfid);
        LatencyStats rmiCek = benchmarkRmiCekStok(rfid, iterations);
        LatencyStats restCek = benchmarkRestCekStok(rfid, iterations);

        printComparison("cekStok", rmiCek, restCek, iterations);

        // --- 2. scanRFID (realistis, mutasi stok) ---
        int stokTersedia = rmiService.cekStok(rfid);
        int scanIterations = Math.min(iterations, stokTersedia);

        System.out.println();
        System.out.println("--- BENCHMARK 2: scanRFID (transaksi nyata, stok berkurang) ---");
        if (scanIterations <= 0) {
            System.out.println("  Lewati: stok " + rfid + " = 0. Refill atau restart server lalu ulangi.");
        } else {
            if (scanIterations < iterations) {
                System.out.printf(
                    "  Peringatan: stok hanya %d → scan dibatasi %d kali (bukan %d).%n",
                    stokTersedia, scanIterations, iterations
                );
                System.out.println("  Restart server untuk stok awal penuh sebelum run berikutnya.");
            }
            System.out.println();

            warmupScan(rfid);
            LatencyStats rmiScan = benchmarkRmiScan(rfid, scanIterations);
            LatencyStats restScan = benchmarkRestScan(rfid, scanIterations);

            printComparison("scanRFID", rmiScan, restScan, scanIterations);

            int stokAkhir = rmiService.cekStok(rfid);
            System.out.printf("%n  Stok %s setelah benchmark scan: %d%n", rfid, stokAkhir);
        }

        System.out.println();
        System.out.println("Selesai. Salin tabel di atas ke laporan Middleware Analysis.");
        System.out.println("============================================================");
    }

    private static void connectRmi() throws Exception {
        Registry registry = LocateRegistry.getRegistry(RMI_HOST, RMI_PORT);
        rmiService = (TransactionService) registry.lookup("TransactionService");
        System.out.println("  [OK] Terhubung ke RMI TransactionService\n");
    }

    private static void verifyRestHealth() throws Exception {
        URL url = URI.create(REST_BASE + "/api/health").toURL();
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(3000);
        conn.setReadTimeout(3000);
        int code = conn.getResponseCode();
        conn.disconnect();
        if (code != 200) {
            throw new IllegalStateException("REST /api/health gagal (HTTP " + code + "). Jalankan start-server.bat.");
        }
        System.out.println("  [OK] REST /api/health online\n");
    }

    // ── Warmup ───────────────────────────────────────────────────────────────

    private static void warmupCekStok(String rfid) throws Exception {
        for (int i = 0; i < WARMUP; i++) {
            rmiService.cekStok(rfid);
            restCekStok(rfid);
        }
    }

    private static void warmupScan(String rfid) throws Exception {
        for (int i = 0; i < Math.min(WARMUP, 3); i++) {
            String kasir = "BENCH-W-" + i;
            rmiService.scanRFID(rfid, kasir);
            restScan(rfid, kasir);
        }
    }

    // ── RMI benchmarks ───────────────────────────────────────────────────────

    private static LatencyStats benchmarkRmiCekStok(String rfid, int n) throws Exception {
        long[] samples = new long[n];
        for (int i = 0; i < n; i++) {
            long t0 = System.nanoTime();
            rmiService.cekStok(rfid);
            samples[i] = System.nanoTime() - t0;
        }
        return LatencyStats.fromNanos(samples);
    }

    private static LatencyStats benchmarkRmiScan(String rfid, int n) throws Exception {
        long[] samples = new long[n];
        for (int i = 0; i < n; i++) {
            long t0 = System.nanoTime();
            rmiService.scanRFID(rfid, "BENCH-RMI-" + i);
            samples[i] = System.nanoTime() - t0;
        }
        return LatencyStats.fromNanos(samples);
    }

    // ── REST benchmarks ──────────────────────────────────────────────────────

    private static LatencyStats benchmarkRestCekStok(String rfid, int n) throws Exception {
        long[] samples = new long[n];
        for (int i = 0; i < n; i++) {
            long t0 = System.nanoTime();
            restCekStok(rfid);
            samples[i] = System.nanoTime() - t0;
        }
        return LatencyStats.fromNanos(samples);
    }

    private static LatencyStats benchmarkRestScan(String rfid, int n) throws Exception {
        long[] samples = new long[n];
        for (int i = 0; i < n; i++) {
            long t0 = System.nanoTime();
            restScan(rfid, "BENCH-REST-" + i);
            samples[i] = System.nanoTime() - t0;
        }
        return LatencyStats.fromNanos(samples);
    }

    private static int restCekStok(String rfid) throws Exception {
        URL url = URI.create(REST_BASE + "/api/stok?rfid=" + rfid).toURL();
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(5000);
        conn.setReadTimeout(5000);
        int code = conn.getResponseCode();
        drain(conn);
        conn.disconnect();
        if (code != 200) {
            throw new IllegalStateException("REST cekStok HTTP " + code);
        }
        return 0;
    }

    private static void restScan(String rfid, String kasirId) throws Exception {
        URL url = URI.create(REST_BASE + "/api/scan").toURL();
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        conn.setConnectTimeout(5000);
        conn.setReadTimeout(5000);

        String body = String.format("{\"rfidTag\":\"%s\",\"kasirId\":\"%s\"}", rfid, kasirId);
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        conn.setFixedLengthStreamingMode(bytes.length);
        try (OutputStream os = conn.getOutputStream()) {
            os.write(bytes);
        }

        int code = conn.getResponseCode();
        drain(conn);
        conn.disconnect();
        if (code != 200) {
            throw new IllegalStateException("REST scanRFID HTTP " + code);
        }
    }

    private static void drain(HttpURLConnection conn) throws Exception {
        InputStream in = conn.getErrorStream();
        if (in == null) {
            in = conn.getInputStream();
        }
        if (in != null) {
            byte[] buf = new byte[512];
            while (in.read(buf) != -1) {
                // buang body response
            }
            in.close();
        }
    }

    // ── Reporting ────────────────────────────────────────────────────────────

    private static void printComparison(String operasi, LatencyStats rmi, LatencyStats rest, int n) {
        System.out.printf("%n  Operasi: %s  (%d request sequential)%n%n", operasi, n);
        System.out.println("  +-------------+------------+------------+------------+------------+");
        System.out.println("  | Middleware  | Avg (ms)   | Min (ms)   | Max (ms)   | Throughput |");
        System.out.println("  +-------------+------------+------------+------------+------------+");
        System.out.printf("  | RMI         | %10.3f | %10.3f | %10.3f | %8.1f/s |%n",
            rmi.avgMs, rmi.minMs, rmi.maxMs, rmi.throughputPerSec(n));
        System.out.printf("  | REST (HTTP) | %10.3f | %10.3f | %10.3f | %8.1f/s |%n",
            rest.avgMs, rest.minMs, rest.maxMs, rest.throughputPerSec(n));
        System.out.println("  +-------------+------------+------------+------------+------------+");

        double diffMs = rest.avgMs - rmi.avgMs;
        double pct = rmi.avgMs > 0 ? (diffMs / rmi.avgMs) * 100.0 : 0;
        String faster = diffMs > 0 ? "RMI lebih cepat" : (diffMs < 0 ? "REST lebih cepat" : "sama");
        System.out.printf("%n  Selisih rata-rata: %+.3f ms (REST vs RMI) → %s", diffMs, faster);
        if (Math.abs(pct) >= 0.1) {
            System.out.printf(" (~%.1f%%)%n", Math.abs(pct));
        } else {
            System.out.println();
        }
    }

    // ── Statistics ───────────────────────────────────────────────────────────

    static final class LatencyStats {
        final double avgMs;
        final double minMs;
        final double maxMs;
        final double totalMs;

        private LatencyStats(double avgMs, double minMs, double maxMs, double totalMs) {
            this.avgMs = avgMs;
            this.minMs = minMs;
            this.maxMs = maxMs;
            this.totalMs = totalMs;
        }

        static LatencyStats fromNanos(long[] nanos) {
            long min = Long.MAX_VALUE;
            long max = 0;
            long sum = 0;
            for (long n : nanos) {
                min = Math.min(min, n);
                max = Math.max(max, n);
                sum += n;
            }
            double avgMs = (sum / (double) nanos.length) / 1_000_000.0;
            return new LatencyStats(
                avgMs,
                min / 1_000_000.0,
                max / 1_000_000.0,
                sum / 1_000_000.0
            );
        }

        double throughputPerSec(int n) {
            return totalMs > 0 ? (n * 1000.0) / totalMs : 0;
        }
    }
}
