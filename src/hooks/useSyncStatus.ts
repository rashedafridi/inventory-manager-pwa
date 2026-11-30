"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { useSyncExternalStore } from "react";
import { dexieDb, openDexieDatabase } from "@/lib/dexie/db";
import { getSyncStatusSnapshot, subscribeSyncStatus } from "@/lib/sync/status-store";
import { useAuth } from "@/contexts/AuthContext";
import { useConnectionStatus } from "@/hooks/useConnectionStatus";
import { SyncStatus } from "@/typesAndConst/inventory";


const serverSnapshot = {
  online: true,
  syncing: false,
  authenticationRequired: false,
  lastSuccessfulSyncAt: null,
  progress: null,
  result: null,
  error: null,
};

const emptyQueue = { pending: 0, processing: 0, failed: 0, failedItems: [], conflicts: 0, conflictItems: [] };

export function useSyncStatus() {
  const { user } = useAuth();
  const runtime = useSyncExternalStore(subscribeSyncStatus, getSyncStatusSnapshot, () => serverSnapshot);
  const online = useConnectionStatus();
  const queue = useLiveQuery(async () => {
    await openDexieDatabase();
    const [allItems, allConflicts] = await Promise.all([dexieDb.syncQueue.toArray(), dexieDb.syncConflicts.where("status").equals("unresolved").toArray()]);
    const items = allItems.filter((item) => !user?.uid || item.userId === user.uid);
    const conflictItems = allConflicts.filter((item) => !user?.uid || item.userId === user.uid || item.userId === "legacy-migration").sort((a, b) => b.createdAt - a.createdAt);
    return {
      pending: items.filter((item) => item.status === SyncStatus.pending).length,
      processing: items.filter((item) => item.status === SyncStatus.processing).length,
      failed: items.filter((item) => item.status === SyncStatus.failed).length,
      failedItems: items.filter((item) => item.status === SyncStatus.failed).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3),
      conflicts: conflictItems.length,
      conflictItems: conflictItems.slice(0, 5),
    };
  }, [user?.uid], emptyQueue);

  return { ...runtime, online, queue: queue ?? emptyQueue };
}
