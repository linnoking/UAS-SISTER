import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  Settings,
  Bell,
  RefreshCw,
  Plus,
  Cpu,
  Layers,
  Database,
  TrendingUp,
  Activity,
  WifiOff,
  Wifi,
  Lock,
  LockOpen,
  ChevronDown,
} from "lucide-react";
import { motion } from "motion/react";
import { StockItem, LogEntry, KasirState, AppNotification, NotificationCategory } from "./types";

// ─── API helpers ────────────────────────────────────────────────────────────
// Semua request diarahkan ke /api (di-proxy Vite → Java HTTP server :8080)

interface BarangAPI {
  rfidTag: string;
  nama: string;
  stok: number;
  harga: number;
}

interface ScanResult {
  sukses: boolean;
  pesan: string;
  stokTerbaru: number;
}

async function apiFetchBarang(): Promise<BarangAPI[]> {
  const res = await fetch("/api/barang");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function apiScan(rfidTag: string, kasirId: string): Promise<ScanResult> {
  const res = await fetch("/api/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rfidTag, kasirId }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

interface RefillResult {
  sukses: boolean;
  rfidTag: string;
  nama: string;
  stokBaru: number;
}

async function apiRefill(rfidTag: string, jumlah: number): Promise<RefillResult> {
  const res = await fetch("/api/refill", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rfidTag, jumlah }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error ?? `HTTP ${res.status}`);
  }
  return res.json();
}

async function apiHealth(): Promise<boolean> {
  try {
    const res = await fetch("/api/health");
    return res.ok;
  } catch {
    return false;
  }
}

interface ReservasiEntry {
  rfidTag: string;
  kasirId: string;
}

interface ReservasiResult {
  sukses: boolean;
  rfidTag: string;
  kasirId: string;
  pesan: string;
}

/** Parse body JSON; jika server mengembalikan HTML 404, beri petunjuk restart server */
async function parseApiJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    if (res.status === 404 || text.trimStart().startsWith("<")) {
      throw new Error(
        "HTTP 404 — endpoint tidak ditemukan. Stop server lalu jalankan ulang start-server.bat (compile ulang)."
      );
    }
    throw new Error(`Respons server bukan JSON: ${text.slice(0, 60)}…`);
  }
}

async function apiFetchReservasi(): Promise<ReservasiEntry[]> {
  const res = await fetch("/api/reservasi");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await parseApiJson<{ reservasi?: ReservasiEntry[] }>(res);
  return data.reservasi ?? [];
}

async function apiReservasi(rfidTag: string, kasirId: string): Promise<ReservasiResult> {
  const res = await fetch("/api/reservasi", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rfidTag, kasirId }),
  });
  const data = await parseApiJson<ReservasiResult & { error?: string }>(res);
  if (!res.ok && res.status !== 409) {
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
  return data;
}

async function apiBatalReservasi(rfidTag: string, kasirId: string): Promise<{ sukses: boolean; pesan: string }> {
  const res = await fetch("/api/batal-reservasi", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rfidTag, kasirId }),
  });
  const data = await parseApiJson<{ sukses: boolean; pesan: string; error?: string }>(res);
  if (!res.ok) {
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
  return data;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Kasir yang dipasangkan ke satu baris stok (KASIR-1 & KASIR-6 → barang ke-0, dst.) */
function kasirsForStockIndex(kasirs: KasirState[], stockIndex: number, stockCount: number): KasirState[] {
  if (stockCount <= 0) return [];
  return kasirs.filter((_, i) => i % stockCount === stockIndex);
}

/** Cek apakah RFID dikunci kasir lain */
function reservationAccess(
  reservations: Record<string, string>,
  rfidTag: string,
  kasirId: string
): { blockedByOther: boolean; isOwner: boolean; owner: string | null } {
  const owner = reservations[rfidTag] ?? null;
  if (!owner) return { blockedByOther: false, isOwner: false, owner: null };
  return {
    blockedByOther: owner !== kasirId,
    isOwner: owner === kasirId,
    owner,
  };
}

/** Konversi data barang dari Java API ke StockItem frontend */
function barangToStockItem(b: BarangAPI, prev?: StockItem): StockItem {
  return {
    id: b.rfidTag,
    name: b.nama,
    stock: b.stok,
    // max = stok awal pertama kali dimuat, atau pertahankan nilai lama
    max: prev?.max ?? Math.max(b.stok, 1),
    sales: prev?.sales ?? 0,
    harga: b.harga,
  };
}

// ─── Main Component ──────────────────────────────────────────────────────────

export default function App() {
  const [isServerOnline, setIsServerOnline] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<string>("Dashboard");
  const [stockItems, setStockItems] = useState<StockItem[]>([]);
  const [kasirs, setKasirs] = useState<KasirState[]>([
    { id: "KASIR-1",  selectedItemId: "", status: "Idle...", isProcessing: false },
    { id: "KASIR-2",  selectedItemId: "", status: "Idle...", isProcessing: false },
    { id: "KASIR-3",  selectedItemId: "", status: "Idle...", isProcessing: false },
    { id: "KASIR-4",  selectedItemId: "", status: "Idle...", isProcessing: false },
    { id: "KASIR-5",  selectedItemId: "", status: "Idle...", isProcessing: false },
    { id: "KASIR-6",  selectedItemId: "", status: "Idle...", isProcessing: false },
    { id: "KASIR-7",  selectedItemId: "", status: "Idle...", isProcessing: false },
    { id: "KASIR-8",  selectedItemId: "", status: "Idle...", isProcessing: false },
    { id: "KASIR-9",  selectedItemId: "", status: "Idle...", isProcessing: false },
    { id: "KASIR-10", selectedItemId: "", status: "Idle...", isProcessing: false },
  ]);
  const [stats, setStats] = useState({ total: 0, success: 0, failed: 0 });
  const [latencyHistory, setLatencyHistory] = useState<number[]>([]);
  /** rfidTag → kasirId yang sedang mengunci barang */
  const [reservations, setReservations] = useState<Record<string, string>>({});

  // Modal refill state
  const [refillModal, setRefillModal] = useState<{ itemId: string; itemName: string } | null>(null);
  const [refillJumlah, setRefillJumlah] = useState<string>("5");
  const [refillLoading, setRefillLoading] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([
    {
      id: "boot-1",
      time: new Date().toLocaleTimeString("id-ID"),
      source: "BOOT_SEQ",
      message: "RFID Distributed Node v2.0 initialized — menghubungkan ke Java RMI Server...",
      type: "warning",
    },
  ]);

  const terminalEndRef = useRef<HTMLDivElement>(null);
  const notifPanelRef = useRef<HTMLDivElement>(null);
  const prevReservationsRef = useRef<Record<string, string>>({});
  const reservationsSyncedRef = useRef(false);
  const lowStockAlertedRef = useRef<Set<string>>(new Set());
  const prevServerOnlineRef = useRef<boolean | null>(null);

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notifPanelOpen, setNotifPanelOpen] = useState(false);

  const pushNotification = useCallback(
    (
      category: NotificationCategory,
      title: string,
      message: string,
      type: LogEntry["type"]
    ) => {
      setNotifications((prev) =>
        [
          {
            id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            time: new Date().toLocaleTimeString("id-ID"),
            category,
            title,
            message,
            type,
            read: false,
          },
          ...prev,
        ].slice(0, 50)
      );
    },
    []
  );

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const recentFailedTx = useMemo(
    () => notifications.filter((n) => n.category === "transaction").slice(0, 5),
    [notifications]
  );

  // Tutup panel notifikasi saat klik di luar
  useEffect(() => {
    if (!notifPanelOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (notifPanelRef.current && !notifPanelRef.current.contains(e.target as Node)) {
        setNotifPanelOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [notifPanelOpen]);

  // Alert stok < 20%
  useEffect(() => {
    stockItems.forEach((item) => {
      const pct = item.max > 0 ? item.stock / item.max : 0;
      if (item.stock > 0 && pct < 0.2) {
        if (!lowStockAlertedRef.current.has(item.id)) {
          lowStockAlertedRef.current.add(item.id);
          pushNotification(
            "stock",
            "Stok menipis",
            `${item.name} (${item.id}): ${item.stock}/${item.max} unit (${Math.round(pct * 100)}%)`,
            "warning"
          );
        }
      } else {
        lowStockAlertedRef.current.delete(item.id);
      }
      if (item.stock === 0 && !lowStockAlertedRef.current.has(`${item.id}-empty`)) {
        lowStockAlertedRef.current.add(`${item.id}-empty`);
        pushNotification(
          "stock",
          "Stok habis",
          `${item.name} (${item.id}) — tidak tersedia untuk dijual`,
          "error"
        );
      }
      if (item.stock > 0) {
        lowStockAlertedRef.current.delete(`${item.id}-empty`);
      }
    });
  }, [stockItems, pushNotification]);

  // Reservasi baru / dibatalkan
  useEffect(() => {
    const prev = prevReservationsRef.current;
    if (!reservationsSyncedRef.current) {
      prevReservationsRef.current = { ...reservations };
      reservationsSyncedRef.current = true;
      return;
    }

    for (const [rfid, kasirId] of Object.entries(reservations)) {
      if (!prev[rfid]) {
        const name = stockItems.find((i) => i.id === rfid)?.name ?? rfid;
        pushNotification(
          "reservation",
          "Reservasi baru",
          `${kasirId} mengunci ${name} (${rfid})`,
          "info"
        );
      }
    }
    for (const rfid of Object.keys(prev)) {
      if (!reservations[rfid]) {
        const name = stockItems.find((i) => i.id === rfid)?.name ?? rfid;
        pushNotification(
          "reservation",
          "Reservasi dibatalkan",
          `Lock ${name} (${rfid}) dilepas oleh ${prev[rfid]}`,
          "warning"
        );
      }
    }
    prevReservationsRef.current = { ...reservations };
  }, [reservations, stockItems, pushNotification]);

  // Server online / offline
  useEffect(() => {
    if (prevServerOnlineRef.current === null) {
      prevServerOnlineRef.current = isServerOnline;
      if (isServerOnline) {
        pushNotification(
          "server",
          "Server online",
          "Java HTTP REST API terhubung di localhost:8080",
          "success"
        );
      }
      return;
    }
    if (prevServerOnlineRef.current !== isServerOnline) {
      if (isServerOnline) {
        pushNotification(
          "server",
          "Server online",
          "Koneksi pulih — sinkronisasi data stok dilanjutkan",
          "success"
        );
      } else {
        pushNotification(
          "server",
          "Server offline",
          "Tidak ada respons dari localhost:8080 — scan/reservasi ditolak",
          "error"
        );
      }
      prevServerOnlineRef.current = isServerOnline;
    }
  }, [isServerOnline, pushNotification]);

  const openNotifPanel = () => {
    setNotifPanelOpen((o) => !o);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  const clearNotifications = () => {
    setNotifications([]);
    setNotifPanelOpen(false);
  };

  const categoryIcon = (cat: NotificationCategory) => {
    switch (cat) {
      case "stock":
        return "📦";
      case "reservation":
        return "🔒";
      case "server":
        return "🖥️";
      case "transaction":
        return "✕";
      default:
        return "•";
    }
  };

  // Auto-scroll terminal
  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  const addLog = useCallback(
    (source: string, message: string, type: LogEntry["type"]) => {
      setLogs((prev) => [
        ...prev,
        {
          id: `log-${Date.now()}-${Math.random()}`,
          time: new Date().toLocaleTimeString("id-ID"),
          source,
          message,
          type,
        },
      ]);
    },
    []
  );

  const loadReservasi = useCallback(async () => {
    try {
      const list = await apiFetchReservasi();
      const map: Record<string, string> = {};
      list.forEach((r) => {
        map[r.rfidTag] = r.kasirId;
      });
      setReservations(map);
    } catch {
      // abaikan jika server belum siap
    }
  }, []);

  // ── Load data dari Java server ──────────────────────────────────────────
  const loadBarang = useCallback(async () => {
    try {
      const data = await apiFetchBarang();
      setStockItems((prev) =>
        data.map((b) => {
          const existing = prev.find((p) => p.id === b.rfidTag);
          return barangToStockItem(b, existing);
        })
      );
      // Set default selectedItemId kasir sesuai baris stok (2 kasir per barang)
      if (data.length > 0) {
        setKasirs((prev) =>
          prev.map((k, i) => ({
            ...k,
            selectedItemId: k.selectedItemId || data[i % data.length].rfidTag,
          }))
        );
      }
      await loadReservasi();
    } catch (err) {
      addLog("API", `Gagal memuat data barang: ${err}`, "error");
    }
  }, [addLog, loadReservasi]);

  // ── Refill stok via Java API ────────────────────────────────────────────
  const handleRefill = async () => {
    if (!refillModal) return;
    const jumlah = parseInt(refillJumlah, 10);
    if (isNaN(jumlah) || jumlah <= 0) {
      addLog("REFILL", "Jumlah tidak valid.", "error");
      return;
    }
    setRefillLoading(true);
    try {
      const result = await apiRefill(refillModal.itemId, jumlah);
      setStockItems((prev) =>
        prev.map((item) =>
          item.id === result.rfidTag
            ? { ...item, stock: result.stokBaru, max: Math.max(item.max, result.stokBaru) }
            : item
        )
      );
      addLog("REFILL", `Stok ${result.nama} berhasil ditambah +${jumlah} → total: ${result.stokBaru}`, "success");
      setRefillModal(null);
      setRefillJumlah("5");
    } catch (err) {
      addLog("REFILL", `Gagal refill: ${err}`, "error");
    } finally {
      setRefillLoading(false);
    }
  };

  // ── Health check & polling ──────────────────────────────────────────────
  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;

    const checkHealth = async () => {
      const online = await apiHealth();
      setIsServerOnline((prev) => {
        if (online && !prev) {
          addLog("SYSTEM", "Java RMI Server terdeteksi ONLINE di :8080", "success");
          loadBarang();
        } else if (!online && prev) {
          addLog("SYSTEM", "Koneksi ke Java RMI Server TERPUTUS.", "error");
        }
        return online;
      });
      if (online) loadBarang();
    };

    checkHealth();
    interval = setInterval(checkHealth, 5000); // poll tiap 5 detik
    return () => clearInterval(interval);
  }, [addLog, loadBarang]);

  // ── Scan RFID via Java API ──────────────────────────────────────────────
  const scanRFID = async (kasirId: string, overrideItemId?: string) => {
    const kasir = kasirs.find((k) => k.id === kasirId);
    if (!kasir) return;

    const rfidTag = overrideItemId || kasir.selectedItemId;
    if (!rfidTag) return;

    setKasirs((prev) =>
      prev.map((k) =>
        k.id === kasirId ? { ...k, isProcessing: true, status: "Processing..." } : k
      )
    );

    const t0 = Date.now();

    if (!isServerOnline) {
      addLog(kasirId, "ERROR: SERVER_UNAVAILABLE — Java server tidak merespons", "error");
      pushNotification(
        "transaction",
        "Transaksi gagal",
        `${kasirId}: server offline — scan ${rfidTag} dibatalkan`,
        "error"
      );
      setStats((prev) => ({ ...prev, failed: prev.failed + 1, total: prev.total + 1 }));
      setKasirs((prev) =>
        prev.map((k) =>
          k.id === kasirId ? { ...k, isProcessing: false, status: "FAILED: Server offline" } : k
        )
      );
      return;
    }

    try {
      const result = await apiScan(rfidTag, kasirId);
      const latency = Date.now() - t0;
      setLatencyHistory((prev) => [...prev, latency]);

      if (result.sukses) {
        setStats((prev) => ({ ...prev, success: prev.success + 1, total: prev.total + 1 }));
        addLog(kasirId, `SUCCESS [${latency}ms]: ${result.pesan}`, "success");
        setKasirs((prev) =>
          prev.map((k) =>
            k.id === kasirId ? { ...k, isProcessing: false, status: "SUCCESS: Authorized" } : k
          )
        );
        // Update stok item yang baru saja dijual
        setStockItems((prev) =>
          prev.map((item) =>
            item.id === rfidTag
              ? { ...item, stock: result.stokTerbaru, sales: item.sales + 1 }
              : item
          )
        );
        await loadReservasi();
      } else {
        setStats((prev) => ({ ...prev, failed: prev.failed + 1, total: prev.total + 1 }));
        addLog(kasirId, `FAILED [${latency}ms]: ${result.pesan}`, "error");
        const failStatus = result.pesan.includes("direservasi")
          ? "FAILED: Locked by other"
          : "FAILED: Out of stock";
        pushNotification(
          "transaction",
          "Transaksi gagal",
          `${kasirId} · ${rfidTag}: ${result.pesan}`,
          "error"
        );
        setKasirs((prev) =>
          prev.map((k) =>
            k.id === kasirId ? { ...k, isProcessing: false, status: failStatus } : k
          )
        );
      }
    } catch (err) {
      const latency = Date.now() - t0;
      setLatencyHistory((prev) => [...prev, latency]);
      setStats((prev) => ({ ...prev, failed: prev.failed + 1, total: prev.total + 1 }));
      addLog(kasirId, `ERROR [${latency}ms]: ${err}`, "error");
      pushNotification(
        "transaction",
        "Transaksi gagal",
        `${kasirId} · ${rfidTag}: ${err}`,
        "error"
      );
      setKasirs((prev) =>
        prev.map((k) =>
          k.id === kasirId ? { ...k, isProcessing: false, status: "ERROR: Network" } : k
        )
      );
    }
  };

  // ── Concurrency test ────────────────────────────────────────────────────
  const triggerConcurrencyTest = async () => {
    addLog("SYSTEM", "Memulai Concurrency Test — semua kasir scan bersamaan (Promise.all)...", "warning");
    await Promise.all(kasirs.map((k) => scanRFID(k.id)));
    addLog("SYSTEM", "Concurrency Test selesai.", "warning");
  };

  const clearLogs = () => {
    setLogs([
      {
        id: `clear-${Date.now()}`,
        time: new Date().toLocaleTimeString("id-ID"),
        source: "SYSTEM",
        message: "Log cleared by operator.",
        type: "warning",
      },
    ]);
  };

  const handleKasirSelectChange = (kasirId: string, itemId: string) => {
    setKasirs((prev) =>
      prev.map((k) => (k.id === kasirId ? { ...k, selectedItemId: itemId } : k))
    );
  };

  const reservasiBarang = async (kasirId: string) => {
    const kasir = kasirs.find((k) => k.id === kasirId);
    if (!kasir?.selectedItemId) return;

    if (!isServerOnline) {
      addLog(kasirId, "ERROR: SERVER_UNAVAILABLE", "error");
      setKasirs((prev) =>
        prev.map((k) =>
          k.id === kasirId ? { ...k, status: "FAILED: Server offline" } : k
        )
      );
      return;
    }

    setKasirs((prev) =>
      prev.map((k) =>
        k.id === kasirId ? { ...k, isProcessing: true, status: "Reserving..." } : k
      )
    );

    try {
      const result = await apiReservasi(kasir.selectedItemId, kasirId);
      if (result.sukses) {
        addLog(kasirId, `RESERVASI OK: ${result.rfidTag} — ${result.pesan}`, "success");
        setKasirs((prev) =>
          prev.map((k) =>
            k.id === kasirId ? { ...k, isProcessing: false, status: "RESERVED" } : k
          )
        );
      } else {
        addLog(kasirId, `RESERVASI GAGAL: ${result.pesan}`, "error");
        pushNotification(
          "reservation",
          "Reservasi gagal",
          `${kasirId}: ${result.pesan}`,
          "error"
        );
        setKasirs((prev) =>
          prev.map((k) =>
            k.id === kasirId ? { ...k, isProcessing: false, status: "RESERVE FAILED" } : k
          )
        );
      }
      await loadReservasi();
    } catch (err) {
      addLog(kasirId, `RESERVASI ERROR: ${err}`, "error");
      pushNotification("reservation", "Reservasi error", `${kasirId}: ${err}`, "error");
      setKasirs((prev) =>
        prev.map((k) =>
          k.id === kasirId ? { ...k, isProcessing: false, status: "ERROR: Network" } : k
        )
      );
    }
  };

  const batalReservasi = async (kasirId: string) => {
    const kasir = kasirs.find((k) => k.id === kasirId);
    if (!kasir?.selectedItemId) return;

    if (!isServerOnline) {
      addLog(kasirId, "ERROR: SERVER_UNAVAILABLE", "error");
      return;
    }

    try {
      const result = await apiBatalReservasi(kasir.selectedItemId, kasirId);
      addLog(kasirId, `BATAL RESERVASI: ${result.pesan}`, "warning");
      setKasirs((prev) =>
        prev.map((k) => (k.id === kasirId ? { ...k, status: "Idle..." } : k))
      );
      await loadReservasi();
    } catch (err) {
      addLog(kasirId, `BATAL ERROR: ${err}`, "error");
    }
  };

  // ── Derived stats ───────────────────────────────────────────────────────
  const healthPct =
    stats.total === 0 ? 100 : Math.round((stats.success / stats.total) * 100);
  const avgLatency =
    latencyHistory.length > 0
      ? Math.round(latencyHistory.reduce((a, b) => a + b, 0) / latencyHistory.length)
      : 0;
  const sortedBySales = [...stockItems].sort((a, b) => b.sales - a.sales);
  const bestSeller = sortedBySales[0]?.sales > 0 ? sortedBySales[0] : null;
  const activeReservationCount = Object.keys(reservations).length;

  // ── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen flex flex-col antialiased bg-[#fdf8f8]">
      {/* Header */}
      <header className="flex flex-col md:flex-row justify-between items-center w-full px-6 py-4 sticky top-0 z-50 bg-[#fdf8f8] border-b-4 border-black">
        <div className="flex flex-wrap items-center gap-4 mb-3 md:mb-0">
          <span className="text-2xl font-black text-black tracking-tighter">SOUVENIR.SYS</span>
          <div
            className={`transition-all duration-300 ${
              isServerOnline ? "bg-[#fee400]" : "bg-[#ffdad6] text-[#93000a]"
            } border-2 md:border-4 border-black px-3 py-1 text-xs font-mono font-bold flex items-center gap-2 shadow-[2px_2px_0px_0px_#000000]`}
          >
            <span className="relative flex h-2.5 w-2.5">
              {isServerOnline && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-black opacity-75" />
              )}
              <span
                className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                  isServerOnline ? "bg-black" : "bg-[#93000a]"
                }`}
              />
            </span>
            {isServerOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            JAVA SERVER: {isServerOnline ? "ONLINE :8080" : "OFFLINE"}
          </div>
        </div>

        <nav className="flex gap-6 items-center text-sm font-bold mb-4 md:mb-0">
          {["Dashboard", "Inventory", "Transactions", "Settings"].map((tab) => (
            <button
              key={tab}
              onClick={() => {
                setActiveTab(tab);
                if (tab !== "Dashboard") addLog("GUI", `Membuka tab ${tab}.`, "info");
              }}
              className={`transition-all pb-1 border-b-4 ${
                activeTab === tab
                  ? "border-[#fee400] text-black"
                  : "border-transparent text-[#444748] hover:text-black hover:border-black/35"
              }`}
            >
              {tab}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-4">
          <button
            onClick={() => loadBarang()}
            className="font-mono text-xs font-black uppercase tracking-wider px-4 py-2 border-2 border-black bg-white hover:bg-[#fee400] shadow-[2px_2px_0px_0px_#000000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer flex items-center gap-2"
          >
            <RefreshCw className="w-3.5 h-3.5" /> REFRESH
          </button>
          <button
            onClick={() => { addLog("GUI", "Settings panel opened.", "info"); setActiveTab("Settings"); }}
            className="p-1 cursor-pointer hover:bg-yellow-400 border border-transparent hover:border-black transition-all"
          >
            <Settings className="w-5 h-5" />
          </button>
          <div className="relative" ref={notifPanelRef}>
            <button
              type="button"
              onClick={openNotifPanel}
              className="relative p-1 cursor-pointer hover:bg-yellow-400 border border-transparent hover:border-black transition-all"
              title="Notifikasi sistem"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 flex items-center justify-center bg-[#ba1a1a] text-white text-[10px] font-mono font-black border-2 border-black rounded-full">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>

            {notifPanelOpen && (
              <div className="absolute right-0 top-full mt-2 w-[min(100vw-2rem,380px)] bg-[#fdf8f8] border-4 border-black shadow-[6px_6px_0px_0px_#000000] z-[100] max-h-[70vh] flex flex-col">
                <div className="flex justify-between items-center border-b-4 border-black px-4 py-3 bg-[#fee400]">
                  <span className="font-black text-sm uppercase">Notifikasi</span>
                  <button
                    type="button"
                    onClick={clearNotifications}
                    className="font-mono text-[10px] font-bold underline hover:no-underline"
                  >
                    Hapus semua
                  </button>
                </div>

                {recentFailedTx.length > 0 && (
                  <div className="border-b-2 border-black px-3 py-2 bg-[#ffdad6]/40">
                    <p className="font-mono text-[10px] font-black uppercase text-[#93000a] mb-1.5">
                      Transaksi gagal terakhir
                    </p>
                    <ul className="space-y-1">
                      {recentFailedTx.map((n) => (
                        <li key={n.id} className="font-mono text-[10px] text-[#93000a] leading-snug">
                          <span className="font-bold">[{n.time}]</span> {n.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="overflow-y-auto flex-1 p-2 space-y-2">
                  {notifications.length === 0 ? (
                    <p className="font-mono text-xs text-neutral-500 text-center py-8">
                      Belum ada notifikasi.
                    </p>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        className={`border-2 border-black p-2.5 text-left ${
                          n.read ? "bg-white opacity-90" : "bg-[#fee400]/30"
                        }`}
                      >
                        <div className="flex justify-between gap-2 items-start">
                          <span className="text-sm leading-none">{categoryIcon(n.category)}</span>
                          <span className="font-mono text-[9px] text-neutral-500 shrink-0">{n.time}</span>
                        </div>
                        <p
                          className={`font-black text-xs uppercase mt-1 ${
                            n.type === "error"
                              ? "text-[#93000a]"
                              : n.type === "success"
                              ? "text-emerald-700"
                              : n.type === "warning"
                              ? "text-amber-800"
                              : "text-black"
                          }`}
                        >
                          {n.title}
                        </p>
                        <p className="font-mono text-[10px] text-neutral-700 mt-0.5 leading-snug">{n.message}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main */}
      <main className="flex-1 px-6 py-8 max-w-7xl w-full mx-auto space-y-8">
        {/* Title */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b-4 border-black pb-6">
          <div>
            <h1 className="text-4xl md:text-5xl font-black uppercase tracking-tighter">
              SMART SOUVENIR RFID SYSTEM
            </h1>
            <p className="text-lg md:text-xl font-medium text-black/80 mt-1 max-w-3xl font-sans">
              Sistem transaksi terdistribusi berbasis Java RMI — data stok real-time dari server.
            </p>
          </div>
        </div>

        {/* Banner jika server offline */}
        {!isServerOnline && (
          <div className="bg-[#ffdad6] border-4 border-[#ba1a1a] p-4 font-mono text-sm font-bold text-[#93000a] flex items-center gap-3">
            <WifiOff className="w-5 h-5 shrink-0" />
            Java RMI Server tidak terdeteksi di localhost:8080. Jalankan{" "}
            <code className="bg-white px-1 border border-[#ba1a1a]">java -cp out server.TransactionServer</code>{" "}
            lalu halaman ini akan otomatis terhubung.
          </div>
        )}

        {activeTab === "Dashboard" && (
          <div className="space-y-8">
            {/* Stats */}
            <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-white border-4 border-black shadow-[4px_4px_0px_0px_#000000] p-6 space-y-4">
                <span className="font-mono text-xs font-bold uppercase tracking-wider text-neutral-500">TOTAL TRANSAKSI</span>
                <div className="text-6xl font-black tracking-tight">{stats.total}</div>
                <div className="h-4 w-full bg-neutral-200 border-2 border-black overflow-hidden">
                  <motion.div className="h-full bg-black" initial={{ width: 0 }} animate={{ width: "100%" }} transition={{ duration: 0.5 }} />
                </div>
              </div>
              <div className="bg-[#fee400] border-4 border-black shadow-[4px_4px_0px_0px_#000000] p-6 space-y-4">
                <div className="flex justify-between items-center">
                  <span className="font-mono text-xs font-bold uppercase tracking-wider">SUKSES</span>
                  <span className="bg-black text-[#fee400] text-[10px] font-mono font-bold px-1.5 py-0.5">RMI OK</span>
                </div>
                <div className="text-6xl font-black tracking-tight">{stats.success}</div>
                <div className="h-4 w-full bg-white/40 border-2 border-black overflow-hidden">
                  <div className="h-full bg-black transition-all duration-300" style={{ width: stats.total === 0 ? "0%" : `${(stats.success / stats.total) * 100}%` }} />
                </div>
              </div>
              <div className="bg-[#ffdad6] border-4 border-black shadow-[4px_4px_0px_0px_#000000] p-6 space-y-4">
                <div className="flex justify-between items-center">
                  <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#93000a]">GAGAL / RMI ERROR</span>
                  <span className="bg-[#ba1a1a] text-white text-[10px] font-mono font-bold px-1.5 py-0.5">FAIL</span>
                </div>
                <div className="text-6xl font-black tracking-tight text-[#93000a]">{stats.failed}</div>
                <div className="h-4 w-full bg-[#93000a]/10 border-2 border-black overflow-hidden">
                  <div className="h-full bg-[#ba1a1a] transition-all duration-300" style={{ width: stats.total === 0 ? "0%" : `${(stats.failed / stats.total) * 100}%` }} />
                </div>
              </div>
            </section>

            {/* Stock + Kasir Panel — satu baris per barang, stok & kasir sejajar */}
            <section className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                <div className="lg:col-span-5 flex justify-between items-center">
                  <h2 className="text-xl font-black uppercase flex items-center gap-2">
                    <Layers className="w-5 h-5 text-[#fee400] stroke-black" />
                    STOK SOUVENIR
                  </h2>
                  <span
                    className={`font-mono text-xs font-bold px-2 py-0.5 border-2 border-black shadow-[2px_2px_0px_0px_#fee400] ${
                      activeReservationCount > 0
                        ? "bg-[#fee400] text-black"
                        : "bg-black text-white"
                    }`}
                    title={
                      activeReservationCount > 0
                        ? `Mutex aktif + ${activeReservationCount} barang direservasi (RSV)`
                        : "Mutex synchronized per RFID — siap (belum ada reservasi)"
                    }
                  >
                    {activeReservationCount > 0
                      ? `MUTEX_LOCKED · ${activeReservationCount} RSV`
                      : "MUTEX_ACTIVE"}
                  </span>
                </div>
                <div className="lg:col-span-7 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                  <h2 className="text-xl font-black uppercase flex items-center gap-2">
                    <Cpu className="w-5 h-5" />
                    PANEL KASIR & SIMULASI
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <select
                        defaultValue=""
                        disabled={!isServerOnline || stockItems.length === 0}
                        onChange={(e) => {
                          const id = e.target.value;
                          if (!id) return;
                          setKasirs((prev) =>
                            prev.map((k) => ({ ...k, selectedItemId: id }))
                          );
                          addLog("SYSTEM", `Semua kasir di-set ke ${id}`, "info");
                          e.target.value = "";
                        }}
                        className="kasir-rfid-select appearance-none bg-white border-2 border-black py-1.5 pl-2 pr-8 font-mono text-[10px] font-bold cursor-pointer disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-[#fee400]"
                        title="Set RFID yang sama untuk semua kasir (uji concurrency)"
                      >
                        <option value="">SET ALL RFID…</option>
                        {stockItems.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.id} — {opt.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5" strokeWidth={3} />
                    </div>
                    <button
                      onClick={triggerConcurrencyTest}
                      disabled={!isServerOnline}
                      className="bg-[#dec800] hover:bg-black hover:text-white text-black font-mono font-black text-xs px-3 py-1.5 border-2 border-black shadow-[2px_2px_0px_0px_#000000] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer disabled:opacity-40"
                    >
                      CONCURRENCY TEST [ALL]
                    </button>
                  </div>
                </div>
              </div>

              {stockItems.length === 0 && (
                <div className="border-4 border-dashed border-black p-8 text-center font-mono text-sm text-neutral-500">
                  {isServerOnline ? "Memuat data dari Java server..." : "Menunggu koneksi ke Java server..."}
                </div>
              )}

              {stockItems.map((item, stockIndex) => {
                const pct = (item.stock / item.max) * 100;
                const colorClass = pct < 20 ? "bg-red-500" : pct < 50 ? "bg-[#fee400]" : "bg-emerald-500";
                const rowKasirs = kasirsForStockIndex(kasirs, stockIndex, stockItems.length);

                return (
                  <div
                    key={item.id}
                    className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch"
                  >
                    <div className="lg:col-span-5 h-full">
                      <div className="h-full bg-white border-4 border-black shadow-[4px_4px_0px_0px_#000000] p-4 flex items-center justify-between gap-4 transition-all hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-[3px_3px_0px_0px_#000000]">
                        <div className="flex-1 space-y-2">
                          <div className="flex justify-between items-center gap-2 flex-wrap">
                            <span className="font-black text-base uppercase tracking-tight">{item.name}</span>
                            <div className="flex items-center gap-1.5 flex-wrap justify-end">
                              {reservations[item.id] && (
                                <span className="font-mono text-[9px] font-bold bg-black text-[#fee400] px-1.5 py-0.5 border border-black flex items-center gap-0.5">
                                  <Lock className="w-2.5 h-2.5" />
                                  {reservations[item.id]}
                                </span>
                              )}
                              <span className="font-mono text-xs text-neutral-500">RFID: {item.id}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-5 bg-neutral-100 border-2 border-black overflow-hidden">
                              <div className={`h-full ${colorClass} border-r-2 border-black transition-all duration-500`} style={{ width: `${Math.max(pct, 2)}%` }} />
                            </div>
                            <span className="font-mono text-[10px] text-neutral-400">Rp{item.harga?.toLocaleString("id-ID") ?? "-"}</span>
                          </div>
                        </div>
                        <div className="text-right min-w-[75px] pl-2 border-l-2 border-neutral-200">
                          <div className="text-2xl font-black tracking-tight">{item.stock}</div>
                          <div className="font-mono text-[10px] uppercase text-neutral-400 font-bold">STOK</div>
                          <button
                            onClick={() => { setRefillModal({ itemId: item.id, itemName: item.name }); setRefillJumlah("5"); }}
                            disabled={!isServerOnline}
                            className="mt-1 border-2 border-black bg-[#fee400] hover:bg-black hover:text-white disabled:opacity-40 active:translate-y-0.5 transition-all text-xs font-bold px-2 py-0.5 w-full"
                            title="Tambah stok"
                          >
                            <Plus className="w-3 h-3 inline" /> Refill
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="lg:col-span-7 flex flex-col gap-3 justify-center h-full">
                      {rowKasirs.map((kasir) => {
                        const isProcessing = kasir.isProcessing;
                        const { blockedByOther, isOwner, owner } = reservationAccess(
                          reservations,
                          kasir.selectedItemId,
                          kasir.id
                        );
                        const statusColor = kasir.status.includes("SUCCESS") || kasir.status.includes("RESERVED")
                          ? "text-emerald-600 font-bold"
                          : kasir.status.includes("FAILED") || kasir.status.includes("ERROR") || kasir.status.includes("RESERVE FAILED")
                          ? "text-red-600 font-bold"
                          : kasir.status.includes("Reserving")
                          ? "text-amber-600 font-bold"
                          : blockedByOther
                          ? "text-orange-600 font-bold"
                          : "text-neutral-500";
                        const effectiveRfid =
                          stockItems.some((o) => o.id === kasir.selectedItemId)
                            ? kasir.selectedItemId
                            : item.id;
                        const selectedOpt =
                          stockItems.find((o) => o.id === effectiveRfid) ?? item;
                        const selectTitle = `${selectedOpt.id} — ${selectedOpt.name} (${selectedOpt.stock} sisa)`;
                        const otherItems = stockItems.filter((o) => o.id !== item.id);
                        return (
                          <div
                            key={kasir.id}
                            className="bg-white border-4 border-black shadow-[4px_4px_0px_0px_#000000] p-3 flex flex-col sm:flex-row items-center gap-3 transition-all hover:-translate-y-0.5 min-h-[52px]"
                          >
                            <div className="bg-black text-white px-3 py-1.5 font-mono font-black text-xs border-2 border-black flex items-center justify-center sm:min-w-[88px] shrink-0">
                              {kasir.id}
                            </div>
                            <div className="flex-1 w-full min-w-[160px] sm:min-w-[200px]">
                              <div className="relative w-full">
                                <select
                                  value={effectiveRfid}
                                  onChange={(e) => handleKasirSelectChange(kasir.id, e.target.value)}
                                  disabled={isProcessing || !isServerOnline || blockedByOther}
                                  title={blockedByOther ? `Dikunci ${owner}` : selectTitle}
                                  className={`kasir-rfid-select w-full appearance-none border-2 border-black py-2 pl-2.5 pr-9 font-mono text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[#fee400] focus:border-black ${
                                    effectiveRfid === item.id
                                      ? "bg-[#fdf8f8]"
                                      : "bg-amber-50"
                                  }`}
                                >
                                  <optgroup label={`Baris · ${item.name}`}>
                                    <option value={item.id}>
                                      {item.id} — {item.name} ({item.stock} sisa)
                                    </option>
                                  </optgroup>
                                  {otherItems.length > 0 && (
                                    <optgroup label="Barang lain">
                                      {otherItems.map((opt) => (
                                        <option key={opt.id} value={opt.id}>
                                          {opt.id} — {opt.name} ({opt.stock} sisa)
                                        </option>
                                      ))}
                                    </optgroup>
                                  )}
                                </select>
                                <ChevronDown
                                  className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 shrink-0"
                                  strokeWidth={3}
                                  aria-hidden
                                />
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-1.5 shrink-0 justify-center sm:justify-start">
                              <button
                                type="button"
                                onClick={() => reservasiBarang(kasir.id)}
                                disabled={isProcessing || !isServerOnline || blockedByOther || isOwner}
                                title={
                                  blockedByOther
                                    ? `Dikunci ${owner} — tidak bisa reservasi`
                                    : isOwner
                                    ? "Anda sudah memegang reservasi"
                                    : "Reservasi barang (lock)"
                                }
                                className="bg-white text-black hover:bg-black hover:text-white border-2 border-black px-2 py-1.5 font-mono font-black text-[10px] shadow-[2px_2px_0px_0px_#000000] disabled:opacity-50 active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition-all cursor-pointer inline-flex items-center gap-1"
                              >
                                <Lock className="w-3 h-3" />
                                RSV
                              </button>
                              <button
                                type="button"
                                onClick={() => batalReservasi(kasir.id)}
                                disabled={!isServerOnline || !isOwner}
                                title={isOwner ? "Batalkan reservasi" : "Hanya pemilik lock yang bisa batal"}
                                className="bg-neutral-100 text-black hover:bg-black hover:text-white border-2 border-black px-2 py-1.5 font-mono font-black text-[10px] shadow-[2px_2px_0px_0px_#000000] disabled:opacity-50 active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition-all cursor-pointer inline-flex items-center gap-1"
                              >
                                <LockOpen className="w-3 h-3" />
                                BATAL
                              </button>
                              <button
                                type="button"
                                onClick={() => scanRFID(kasir.id)}
                                disabled={
                                  isProcessing ||
                                  !isServerOnline ||
                                  stockItems.length === 0 ||
                                  blockedByOther
                                }
                                title={
                                  blockedByOther
                                    ? `Scan ditolak — barang dikunci ${owner}`
                                    : "Scan RFID / transaksi jual"
                                }
                                className="bg-[#fee400] text-black hover:bg-black hover:text-white border-2 border-black px-3 py-1.5 font-mono font-black text-xs tracking-wider shadow-[2px_2px_0px_0px_#000000] disabled:opacity-50 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer inline-flex items-center justify-center gap-1.5"
                              >
                                {isProcessing ? (
                                  <span className="animate-spin inline-block w-3.5 h-3.5 border-2 border-black border-t-transparent" />
                                ) : (
                                  "SCAN RFID"
                                )}
                              </button>
                            </div>
                            <div className={`font-mono text-xs italic ${statusColor} sm:min-w-[120px] text-center sm:text-left truncate shrink-0`}>
                              {blockedByOther && kasir.status === "Idle..."
                                ? `LOCKED: ${owner}`
                                : kasir.status}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </section>

            {/* Analytics */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-8 bg-white border-4 border-black shadow-[4px_4px_0px_0px_#000000] p-6 space-y-6 overflow-hidden">
                <div className="flex justify-between items-center border-b-2 border-black pb-3">
                  <h3 className="text-lg font-black uppercase flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-emerald-500" />
                    Grafik Penjualan Per Item
                  </h3>
                  {bestSeller && (
                    <span className="font-mono text-xs font-bold text-neutral-500">
                      Best Seller: <span className="bg-black text-[#fee400] px-1">{bestSeller.id}</span>
                    </span>
                  )}
                </div>
                <div className="h-64 w-full flex items-end gap-3 md:gap-6 border-b-4 border-black pb-2 overflow-x-auto min-h-[220px]">
                  {stockItems.map((item) => {
                    const maxSales = Math.max(...stockItems.map((i) => i.sales), 1);
                    const percent = (item.sales / maxSales) * 100;
                    return (
                      <div key={item.id} className="flex-1 flex flex-col items-center gap-2 group self-end">
                        <div className="relative w-full flex items-end justify-center h-40">
                          <div
                            className="w-full bg-black border-x-[2px] border-t-[2px] border-black transition-all duration-500 group-hover:bg-[#fee400] relative"
                            style={{ height: `${percent > 0 ? percent : 4}%` }}
                          >
                            <span className="absolute -top-7 left-1/2 -translate-x-1/2 font-mono text-xs font-bold bg-white px-1 border border-black z-10 shadow-[1px_1px_0px_#000000]">
                              {item.sales}
                            </span>
                          </div>
                        </div>
                        <span className="font-mono text-xs font-bold tracking-tight bg-neutral-100 border border-black px-1.5 py-0.5">
                          {item.id}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-4 bg-black text-white border-4 border-black shadow-[4px_4px_0px_0px_#000000] p-6 flex flex-col justify-between items-center gap-6">
                <h3 className="text-lg font-black uppercase text-center border-b border-neutral-800 w-full pb-3 flex items-center justify-center gap-2">
                  <Activity className="w-5 h-5 text-[#fee400]" />
                  Node Health
                </h3>
                <div className="relative w-44 h-44 border-8 border-neutral-800 rounded-full flex items-center justify-center">
                  <div
                    className="absolute inset-0 rounded-full transition-all duration-500"
                    style={{ background: `conic-gradient(#fee400 0%, #fee400 ${healthPct}%, #ba1a1a ${healthPct}%)` }}
                  />
                  <div className="absolute inset-2 bg-black rounded-full" />
                  <div className="z-10 bg-black px-3 py-1 font-mono text-sm border-2 border-white text-center font-bold tracking-tight">
                    <span className="text-xl text-[#fee400] block">{healthPct}%</span>
                    <span>OK</span>
                  </div>
                </div>
                <div className="w-full text-center space-y-1">
                  <p className="font-mono text-xs text-neutral-400">
                    RMI LATENCY AVG: <span className="text-white font-bold">{avgLatency}ms</span>
                  </p>
                  <p className="font-mono text-[10px] text-neutral-500">
                    {isServerOnline ? "Java RMI Server Aktif" : "Server Offline"}
                  </p>
                </div>
              </div>
            </section>

            {/* Terminal Log */}
            <section className="space-y-4">
              <div className="flex justify-between items-center">
                <h2 className="text-xl font-black uppercase flex items-center gap-2">
                  <Database className="w-5 h-5 text-neutral-600" />
                  SISTEM LOG / TERMINAL
                </h2>
                <div className="flex items-center gap-4">
                  <span className="font-mono text-[11px] text-neutral-500 hidden sm:inline">
                    Java RMI ↔ React Bridge
                  </span>
                  <button
                    onClick={clearLogs}
                    className="font-mono text-xs font-bold text-black border-2 border-black bg-[#ffdad6] hover:bg-red-500 hover:text-white px-3 py-1 shadow-[2px_2px_0px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition-all cursor-pointer"
                  >
                    Hapus Log
                  </button>
                </div>
              </div>
              <div className="bg-black text-[#fdf8f8] p-6 h-96 overflow-y-auto font-mono text-xs border-[8px] border-black shadow-[8px_8px_0px_0px_#fee400]">
                {logs.map((log) => {
                  const color =
                    log.type === "success"
                      ? "text-emerald-400"
                      : log.type === "error"
                      ? "text-red-400"
                      : log.type === "warning"
                      ? "text-yellow-300"
                      : "text-neutral-400";
                  return (
                    <div key={log.id} className="flex gap-3 mb-1 leading-relaxed">
                      <span className="text-neutral-600 shrink-0">[{log.time}]</span>
                      <span className="text-[#fee400] shrink-0 font-bold">[{log.source}]</span>
                      <span className={color}>{log.message}</span>
                    </div>
                  );
                })}
                <div ref={terminalEndRef} />
              </div>
            </section>
          </div>
        )}

        {activeTab === "Inventory" && (
          <div className="space-y-6">
            <h2 className="text-2xl font-black uppercase">Manajemen Inventaris</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {stockItems.map((item) => (
                <div key={item.id} className="bg-white border-4 border-black shadow-[4px_4px_0px_0px_#000000] p-6 space-y-3">
                  <div className="flex justify-between items-start">
                    <h3 className="font-black text-lg uppercase">{item.name}</h3>
                    <span className="font-mono text-xs bg-black text-white px-2 py-0.5">{item.id}</span>
                  </div>
                  <div className="space-y-1 font-mono text-sm">
                    <div className="flex justify-between"><span className="text-neutral-500">Stok</span><span className="font-bold">{item.stock} unit</span></div>
                    <div className="flex justify-between"><span className="text-neutral-500">Terjual</span><span className="font-bold text-emerald-600">{item.sales} unit</span></div>
                    <div className="flex justify-between"><span className="text-neutral-500">Harga</span><span className="font-bold">Rp{item.harga?.toLocaleString("id-ID") ?? "-"}</span></div>
                  </div>
                  <div className="h-3 bg-neutral-100 border-2 border-black overflow-hidden">
                    <div
                      className={`h-full transition-all duration-500 ${item.stock / item.max < 0.2 ? "bg-red-500" : item.stock / item.max < 0.5 ? "bg-[#fee400]" : "bg-emerald-500"}`}
                      style={{ width: `${(item.stock / item.max) * 100}%` }}
                    />
                  </div>
                  <button
                    onClick={() => { setRefillModal({ itemId: item.id, itemName: item.name }); setRefillJumlah("5"); }}
                    disabled={!isServerOnline}
                    className="w-full bg-[#fee400] hover:bg-black hover:text-white border-2 border-black px-4 py-2 font-mono font-black text-xs tracking-wider shadow-[2px_2px_0px_0px_#000000] disabled:opacity-40 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Plus className="w-4 h-4" /> TAMBAH STOK
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === "Transactions" && (
          <div className="space-y-6">
            <h2 className="text-2xl font-black uppercase">Ringkasan Transaksi</h2>
            <div className="bg-white border-4 border-black shadow-[4px_4px_0px_0px_#000000] p-6 font-mono space-y-3">
              <div className="flex justify-between border-b-2 border-black pb-2"><span className="font-bold">Total Transaksi</span><span>{stats.total}</span></div>
              <div className="flex justify-between border-b-2 border-black pb-2 text-emerald-600"><span className="font-bold">Sukses</span><span>{stats.success}</span></div>
              <div className="flex justify-between border-b-2 border-black pb-2 text-red-600"><span className="font-bold">Gagal</span><span>{stats.failed}</span></div>
              <div className="flex justify-between border-b-2 border-black pb-2"><span className="font-bold">Success Rate</span><span>{healthPct}%</span></div>
              <div className="flex justify-between"><span className="font-bold">Avg Latency</span><span>{avgLatency}ms</span></div>
            </div>
          </div>
        )}

        {activeTab === "Settings" && (
          <div className="space-y-6">
            <h2 className="text-2xl font-black uppercase">Konfigurasi Sistem</h2>
            <div className="bg-white border-4 border-black shadow-[4px_4px_0px_0px_#000000] p-6 font-mono space-y-4">
              <div className="space-y-1">
                <p className="font-bold text-sm uppercase">Java RMI Server</p>
                <p className="text-neutral-500 text-xs">Host: localhost | RMI Port: 1099 | HTTP Port: 8080</p>
              </div>
              <div className="space-y-1">
                <p className="font-bold text-sm uppercase">Status Koneksi</p>
                <p className={`text-xs font-bold ${isServerOnline ? "text-emerald-600" : "text-red-600"}`}>
                  {isServerOnline ? "● ONLINE — terhubung ke Java HTTP REST API" : "● OFFLINE — server tidak merespons"}
                </p>
              </div>
              <div className="space-y-1">
                <p className="font-bold text-sm uppercase">Endpoint API</p>
                <div className="text-xs text-neutral-600 space-y-0.5">
                  <p>GET  /api/health</p>
                  <p>GET  /api/barang</p>
                  <p>POST /api/scan  ← body: {`{ rfidTag, kasirId }`}</p>
                  <p>GET  /api/reservasi — daftar lock aktif</p>
                  <p>POST /api/reservasi — reservasi barang</p>
                  <p>POST /api/batal-reservasi</p>
                  <p>GET  /api/stok?rfid=RF-001</p>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Modal Refill Stok */}
      {refillModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
          <div className="bg-[#fdf8f8] border-4 border-black shadow-[8px_8px_0px_0px_#fee400] p-8 w-full max-w-sm space-y-6">
            {/* Header modal */}
            <div className="flex justify-between items-start">
              <div>
                <h2 className="text-xl font-black uppercase">Tambah Stok</h2>
                <p className="font-mono text-sm text-neutral-600 mt-1">
                  {refillModal.itemName}{" "}
                  <span className="bg-black text-white text-xs px-1">{refillModal.itemId}</span>
                </p>
              </div>
              <button
                onClick={() => setRefillModal(null)}
                className="font-black text-xl leading-none hover:text-red-600 transition-colors"
              >
                ✕
              </button>
            </div>

            {/* Stok saat ini */}
            <div className="bg-neutral-100 border-2 border-black p-3 font-mono text-sm flex justify-between">
              <span className="text-neutral-500">Stok saat ini</span>
              <span className="font-black text-lg">
                {stockItems.find((i) => i.id === refillModal.itemId)?.stock ?? "—"} unit
              </span>
            </div>

            {/* Input jumlah */}
            <div className="space-y-2">
              <label className="font-mono text-xs font-bold uppercase tracking-wider">
                Jumlah yang ditambahkan
              </label>
              <div className="flex gap-2">
                {[1, 5, 10, 20].map((n) => (
                  <button
                    key={n}
                    onClick={() => setRefillJumlah(String(n))}
                    className={`flex-1 border-2 border-black py-2 font-mono font-black text-sm transition-all ${
                      refillJumlah === String(n)
                        ? "bg-black text-white"
                        : "bg-white hover:bg-[#fee400]"
                    }`}
                  >
                    +{n}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min={1}
                max={100}
                value={refillJumlah}
                onChange={(e) => setRefillJumlah(e.target.value)}
                className="w-full border-2 border-black p-3 font-mono text-lg font-bold focus:outline-none focus:ring-2 focus:ring-[#fee400] bg-white"
                placeholder="Masukkan jumlah..."
              />
              <p className="font-mono text-[11px] text-neutral-400">Maksimal 100 unit per refill</p>
            </div>

            {/* Preview stok baru */}
            <div className="bg-[#fee400] border-2 border-black p-3 font-mono text-sm flex justify-between items-center">
              <span className="font-bold">Stok setelah refill</span>
              <span className="font-black text-lg">
                {(stockItems.find((i) => i.id === refillModal.itemId)?.stock ?? 0) +
                  (parseInt(refillJumlah, 10) || 0)}{" "}
                unit
              </span>
            </div>

            {/* Tombol aksi */}
            <div className="flex gap-3">
              <button
                onClick={() => setRefillModal(null)}
                className="flex-1 border-2 border-black bg-white hover:bg-neutral-100 py-3 font-mono font-black text-sm transition-all"
              >
                BATAL
              </button>
              <button
                onClick={handleRefill}
                disabled={refillLoading || !refillJumlah || parseInt(refillJumlah, 10) <= 0}
                className="flex-1 border-2 border-black bg-black text-white hover:bg-neutral-800 py-3 font-mono font-black text-sm shadow-[2px_2px_0px_0px_#fee400] disabled:opacity-50 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all flex items-center justify-center gap-2"
              >
                {refillLoading ? (
                  <span className="animate-spin inline-block w-4 h-4 border-2 border-white border-t-transparent" />
                ) : (
                  <><Plus className="w-4 h-4" /> KONFIRMASI</>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
