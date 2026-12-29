import type { GeoPoint, ProblemType } from '../shared/types.ts';

export interface QueuedSosRequest {
  clientRequestId: string;
  problemType: ProblemType;
  landmark: string;
  notes: string;
  driverLocation: GeoPoint;
  queuedAt: string;
}

const STORAGE_KEY = 'sahayak_offline_sos_queue_v1';

export function readOfflineSosQueue(): QueuedSosRequest[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedSosRequest[]) : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineSos(req: Omit<QueuedSosRequest, 'queuedAt'>): QueuedSosRequest {
  const entry: QueuedSosRequest = {
    ...req,
    queuedAt: new Date().toISOString(),
  };
  const current = readOfflineSosQueue().filter(
    (item) => item.clientRequestId !== entry.clientRequestId
  );
  current.unshift(entry);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(current.slice(0, 5)));
  } catch {
    // Storage quota full — caller still has call/SMS fallback
  }
  return entry;
}

export function removeOfflineSos(clientRequestId: string): void {
  try {
    const next = readOfflineSosQueue().filter((item) => item.clientRequestId !== clientRequestId);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}
