import type { QueueProgress, QueueProcessingResult } from "./processor";

export interface SyncStatusSnapshot {
  online: boolean;
  syncing: boolean;
  authenticationRequired: boolean;
  lastSuccessfulSyncAt: number | null;
  progress: QueueProgress | null;
  result: QueueProcessingResult | null;
  error: string | null;
}

const listeners = new Set<() => void>();
const initialSnapshot: SyncStatusSnapshot = {
  online: true,
  syncing: false,
  authenticationRequired: false,
  lastSuccessfulSyncAt: null,
  progress: null,
  result: null,
  error: null,
};
let snapshot: SyncStatusSnapshot = initialSnapshot;

export function getSyncStatusSnapshot(): SyncStatusSnapshot { return snapshot; }
export function getServerSyncStatusSnapshot(): SyncStatusSnapshot { return initialSnapshot; }
export function subscribeSyncStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function updateSyncStatus(patch: Partial<SyncStatusSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach((listener) => listener());
}
