package client;

import common.TransactionService;

import java.rmi.registry.LocateRegistry;
import java.rmi.registry.Registry;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Concurrency Test - Simulasi 10 kasir scan RFID bersamaan
 *
 * Skenario pengujian:
 * 1. 10 kasir scan barang yang SAMA bersamaan → stok tidak boleh minus
 * 2. 10 kasir scan barang berbeda bersamaan → semua sukses
 * 3. Scan barang sampai habis → transaksi ditolak
 *
 * Cara jalankan: java client.ConcurrencyTest
 */
public class ConcurrencyTest {

    private static TransactionService service;

    // Counter hasil (thread-safe pakai AtomicInteger)
    private static final AtomicInteger totalSukses = new AtomicInteger(0);
    private static final AtomicInteger totalGagal  = new AtomicInteger(0);

    public static void main(String[] args) throws Exception {
        System.out.println("=== Smart Souvenir Concurrency Test ===\n");

        // Connect ke RMI Server
        Registry registry = LocateRegistry.getRegistry("localhost", 1099);
        service = (TransactionService) registry.lookup("TransactionService");
        System.out.println("Terhubung ke server!\n");

        // Jalankan 3 skenario pengujian
        skenario1_SatuBarangBanyakKasir();
        Thread.sleep(1000);

        skenario2_BanyakBarangBanyakKasir();
        Thread.sleep(1000);

        skenario3_SampaiHabis();
    }

    // =========================================================
    // SKENARIO 1: Semua kasir rebutan 1 barang yang sama
    // =========================================================

    private static void skenario1_SatuBarangBanyakKasir() throws Exception {
        System.out.println("--- SKENARIO 1: 10 Kasir scan RF-002 (Stok: 3) bersamaan ---");
        System.out.println("Harapan: Hanya 3 transaksi sukses, 7 gagal, stok tidak minus\n");

        int jumlahKasir = 10;
        String rfidTarget = "RF-002"; // stok 3

        jalankanConcurrentScan(jumlahKasir, rfidTarget, "Skenario 1");

        // Verifikasi stok tidak minus
        int stokAkhir = service.cekStok(rfidTarget);
        System.out.println("Verifikasi stok akhir RF-002: " + stokAkhir);
        System.out.println(stokAkhir >= 0 ? "✓ PASS: Stok tidak minus!" : "✗ FAIL: Stok minus! Ada race condition!\n");
        System.out.println();
    }

    // =========================================================
    // SKENARIO 2: Kasir scan barang berbeda bersamaan
    // =========================================================

    private static void skenario2_BanyakBarangBanyakKasir() throws Exception {
        System.out.println("--- SKENARIO 2: 5 kasir scan barang berbeda bersamaan ---");
        System.out.println("Harapan: Semua 5 transaksi sukses\n");

        String[] rfids = {"RF-001", "RF-003", "RF-004", "RF-005", "RF-001"};
        int jumlahKasir = rfids.length;

        ExecutorService pool = Executors.newFixedThreadPool(jumlahKasir);
        CountDownLatch latch = new CountDownLatch(1);
        List<Future<String>> futures = new ArrayList<>();

        for (int i = 0; i < jumlahKasir; i++) {
            final String kasirId = "KASIR-" + (i + 1);
            final String rfid = rfids[i];

            futures.add(pool.submit(() -> {
                latch.await(); // tunggu semua thread siap
                return service.scanRFID(rfid, kasirId);
            }));
        }

        long start = System.currentTimeMillis();
        latch.countDown(); // Lepas semua kasir bersamaan!

        for (int i = 0; i < futures.size(); i++) {
            String hasil = futures.get(i).get(5, TimeUnit.SECONDS);
            String status = hasil.startsWith("SUKSES") ? "✓" : "✗";
            System.out.printf("  [KASIR-%d] %s %s%n", i + 1, status, hasil);
        }

        long durasi = System.currentTimeMillis() - start;
        System.out.printf("%nWaktu eksekusi: %d ms%n%n", durasi);
        pool.shutdown();
    }

    // =========================================================
    // SKENARIO 3: Beli sampai stok habis
    // =========================================================

    private static void skenario3_SampaiHabis() throws Exception {
        System.out.println("--- SKENARIO 3: Beli RF-004 (Kaos) sampai habis ---");

        int stokAwal = service.cekStok("RF-004");
        System.out.println("Stok awal RF-004: " + stokAwal);
        System.out.println("Mencoba beli " + (stokAwal + 3) + " kali (lebih dari stok)...\n");

        int jumlahPercobaan = stokAwal + 3;
        jalankanConcurrentScan(jumlahPercobaan, "RF-004", "Skenario 3");

        int stokAkhir = service.cekStok("RF-004");
        System.out.println("Stok akhir: " + stokAkhir);
        System.out.println(stokAkhir == 0 ? "✓ Stok 0, tidak minus. Server benar!" : "✗ Ada masalah!");
    }

    // =========================================================
    // HELPER: Jalankan N kasir scan RFID yang sama bersamaan
    // =========================================================

    private static void jalankanConcurrentScan(int jumlahKasir, String rfid, String label) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(jumlahKasir);
        CountDownLatch startLatch  = new CountDownLatch(1);
        CountDownLatch doneLatch   = new CountDownLatch(jumlahKasir);

        AtomicInteger sukses = new AtomicInteger(0);
        AtomicInteger gagal  = new AtomicInteger(0);

        for (int i = 1; i <= jumlahKasir; i++) {
            final String kasirId = "KASIR-" + i;
            pool.submit(() -> {
                try {
                    startLatch.await(); // tunggu aba-aba
                    String hasil = service.scanRFID(rfid, kasirId);
                    boolean ok = hasil.startsWith("SUKSES");
                    System.out.printf("  [%s] %s %s%n", kasirId, ok ? "✓" : "✗", hasil);
                    if (ok) sukses.incrementAndGet();
                    else    gagal.incrementAndGet();
                } catch (Exception e) {
                    System.err.printf("  [%s] ERROR: %s%n", kasirId, e.getMessage());
                    gagal.incrementAndGet();
                } finally {
                    doneLatch.countDown();
                }
            });
        }

        long start = System.currentTimeMillis();
        startLatch.countDown(); // Lepas semua bersamaan!
        doneLatch.await(10, TimeUnit.SECONDS);
        long durasi = System.currentTimeMillis() - start;

        System.out.printf("%n[%s] HASIL: Sukses=%d | Gagal=%d | Durasi=%d ms%n",
            label, sukses.get(), gagal.get(), durasi);

        totalSukses.addAndGet(sukses.get());
        totalGagal.addAndGet(gagal.get());

        pool.shutdown();
    }
}
