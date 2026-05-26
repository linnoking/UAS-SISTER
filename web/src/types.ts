export interface StockItem {
  id: string;
  name: string;
  stock: number;
  max: number;
  sales: number;
  harga?: number;
}

export interface LogEntry {
  id: string;
  time: string;
  source: string;
  message: string;
  type: 'success' | 'error' | 'warning' | 'info';
}

export interface KasirState {
  id: string;
  selectedItemId: string;
  status: string;
  isProcessing: boolean;
}

export type NotificationCategory = "stock" | "reservation" | "server" | "transaction";

export interface AppNotification {
  id: string;
  time: string;
  category: NotificationCategory;
  title: string;
  message: string;
  type: LogEntry["type"];
  read: boolean;
}
