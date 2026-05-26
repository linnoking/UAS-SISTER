package client;

import common.TransactionService;

import java.rmi.registry.LocateRegistry;
import java.rmi.registry.Registry;
import java.util.List;
import java.util.Scanner;

/**
 * Kasir Client - Simulasi RFID Scanner di kasir
 *
 * Cara pakai:
 * 1. Jalankan TransactionServer dulu
 * 2. Jalankan CashierClient
 * 3. Input RFID tag secara manual atau pilih dari daftar
 */
public class CashierClient {

    private static TransactionService service;
    private static String kasirId;

    public static void main(String[] args) {
        // Tentukan ID kasir (bisa dari args atau default)
        kasirId = (args.length > 0) ? args[0] : "KASIR-1";

        System.out.println("=== Smart Souvenir RFID Client ===");
        System.out.println("Kasir ID: " + kasirId);

        // Koneksi ke RMI Server
        if (!connect()) {
            System.err.println("Gagal connect ke server. Pastikan server sudah berjalan!");
            return;
        }

        System.out.println("Berhasil terhubung ke Transaction Server!\n");
        jalankanKasir();
    }

    /**
     * Koneksi ke RMI Registry
     */
    private static boolean connect() {
        try {
            String host = "localhost"; // ganti IP server jika beda komputer
            Registry registry = LocateRegistry.getRegistry(host, 1099);
            service = (TransactionService) registry.lookup("TransactionService");
            System.out.println("Terhubung ke RMI Server di " + host + ":1099");
            return true;
        } catch (Exception e) {
            System.err.println("Koneksi gagal: " + e.getMessage());
            return false;
        }
    }

    /**
     * Menu utama kasir
     */
    private static void jalankanKasir() {
        Scanner scanner = new Scanner(System.in);

        while (true) {
            System.out.println("==============================");
            System.out.println("  [1] Tampilkan daftar barang");
            System.out.println("  [2] Scan RFID barang");
            System.out.println("  [3] Cek stok barang");
            System.out.println("  [4] Reservasi barang (RMI)");
            System.out.println("  [5] Batalkan reservasi (RMI)");
            System.out.println("  [6] Keluar");
            System.out.print("Pilih: ");

            String pilihan = scanner.nextLine().trim();

            switch (pilihan) {
                case "1":
                    tampilkanBarang();
                    break;
                case "2":
                    scanBarang(scanner);
                    break;
                case "3":
                    cekStok(scanner);
                    break;
                case "4":
                    reservasiBarang(scanner);
                    break;
                case "5":
                    batalReservasi(scanner);
                    break;
                case "6":
                    System.out.println("Kasir " + kasirId + " logout.");
                    return;
                default:
                    System.out.println("Pilihan tidak valid.");
            }
            System.out.println();
        }
    }

    /**
     * Tampilkan semua barang dari server
     */
    private static void tampilkanBarang() {
        try {
            System.out.println("\n--- Daftar Barang Souvenir ---");
            List<String> daftar = service.getDaftarBarang();
            daftar.forEach(b -> System.out.println("  " + b));
        } catch (Exception e) {
            System.err.println("Error: " + e.getMessage());
        }
    }

    /**
     * Scan RFID dan proses transaksi
     */
    private static void scanBarang(Scanner scanner) {
        try {
            // Tampilkan pilihan dulu
            tampilkanBarang();

            System.out.print("\nMasukkan RFID tag (contoh: RF-001): ");
            String rfid = scanner.nextLine().trim().toUpperCase();

            if (rfid.isEmpty()) {
                System.out.println("RFID tidak boleh kosong.");
                return;
            }

            System.out.println("Scanning " + rfid + "...");

            // Kirim RMI call ke server
            String hasil = service.scanRFID(rfid, kasirId);
            System.out.println("Hasil: " + hasil);

        } catch (java.rmi.ConnectException e) {
            System.err.println("ERROR: Server tidak merespons! Pastikan server aktif.");
        } catch (Exception e) {
            System.err.println("Error transaksi: " + e.getMessage());
        }
    }

    /**
     * Cek stok tanpa membeli
     */
    private static void cekStok(Scanner scanner) {
        try {
            System.out.print("Masukkan RFID tag: ");
            String rfid = scanner.nextLine().trim().toUpperCase();

            int stok = service.cekStok(rfid);
            if (stok == -1) {
                System.out.println("Barang tidak ditemukan.");
            } else {
                System.out.println("Stok " + rfid + ": " + stok + " unit");
            }
        } catch (Exception e) {
            System.err.println("Error: " + e.getMessage());
        }
    }

    /**
     * Reservasi barang — lock sementara sebelum transaksi/scan
     */
    private static void reservasiBarang(Scanner scanner) {
        try {
            System.out.print("Masukkan RFID tag untuk reservasi: ");
            String rfid = scanner.nextLine().trim().toUpperCase();
            if (rfid.isEmpty()) {
                System.out.println("RFID tidak boleh kosong.");
                return;
            }
            boolean ok = service.reservasiBarang(rfid, kasirId);
            if (ok) {
                System.out.println("Reservasi OK — " + rfid + " dikunci untuk " + kasirId);
            } else {
                System.out.println("Reservasi GAGAL — stok habis atau sudah direservasi kasir lain.");
            }
        } catch (java.rmi.ConnectException e) {
            System.err.println("ERROR: Server tidak merespons!");
        } catch (Exception e) {
            System.err.println("Error reservasi: " + e.getMessage());
        }
    }

    /**
     * Batalkan reservasi milik kasir ini
     */
    private static void batalReservasi(Scanner scanner) {
        try {
            System.out.print("Masukkan RFID tag: ");
            String rfid = scanner.nextLine().trim().toUpperCase();
            if (rfid.isEmpty()) {
                System.out.println("RFID tidak boleh kosong.");
                return;
            }
            service.batalReservasi(rfid, kasirId);
            System.out.println("Permintaan batal reservasi dikirim untuk " + rfid);
        } catch (java.rmi.ConnectException e) {
            System.err.println("ERROR: Server tidak merespons!");
        } catch (Exception e) {
            System.err.println("Error: " + e.getMessage());
        }
    }
}
