package common;

import java.io.Serializable;

/**
 * Model data barang souvenir
 * Implements Serializable agar bisa dikirim via RMI
 */
public class Barang implements Serializable {

    private static final long serialVersionUID = 1L;

    private String rfidTag;
    private String nama;
    private int stok;
    private double harga;

    public Barang(String rfidTag, String nama, int stok, double harga) {
        this.rfidTag = rfidTag;
        this.nama    = nama;
        this.stok    = stok;
        this.harga   = harga;
    }

    public String getRfidTag() { return rfidTag; }
    public String getNama()    { return nama; }
    public int    getStok()    { return stok; }
    public double getHarga()   { return harga; }

    public synchronized void kurangiStok() {
        if (stok > 0) stok--;
    }

    public synchronized void tambahStok(int jumlah) {
        if (jumlah > 0) stok += jumlah;
    }

    public synchronized boolean tersedia() {
        return stok > 0;
    }

    @Override
    public String toString() {
        return String.format("[%s] %s | Stok: %d | Harga: Rp%.0f", rfidTag, nama, stok, harga);
    }
}
