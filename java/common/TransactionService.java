package common;

import java.rmi.Remote;
import java.rmi.RemoteException;
import java.util.List;

/**
 * Interface RMI untuk Smart Souvenir Transaction Service
 * Semua method harus throws RemoteException
 */
public interface TransactionService extends Remote {

    // Scan RFID barang dan kurangi stok
    String scanRFID(String rfidTag, String kasirId) throws RemoteException;

    // Cek stok barang berdasarkan RFID tag
    int cekStok(String rfidTag) throws RemoteException;

    // Ambil semua data barang
    List<String> getDaftarBarang() throws RemoteException;

    // Reservasi barang (lock stok sementara)
    boolean reservasiBarang(String rfidTag, String kasirId) throws RemoteException;

    // Batalkan reservasi
    void batalReservasi(String rfidTag, String kasirId) throws RemoteException;
}
