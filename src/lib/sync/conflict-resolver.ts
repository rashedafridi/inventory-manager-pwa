import type { Product, SyncConflict, SyncQueueItem } from "@/typesAndConst/inventory";;
import { dexieDb, openDexieDatabase } from "@/lib/dexie/db";

export interface ProductVersionComparison {
  conflict: boolean;
  local: Product;
  remote: Record<string, unknown>;
  reason?: string;
}

export function detectProductVersionConflict(item: SyncQueueItem, remote: Record<string, unknown>): ProductVersionComparison | null {
  if (item.entityType !== "product" || item.operation === "create") return null;
  const baseUpdatedAt = item.payload.baseUpdatedAt;
  const baseRevision = item.payload.baseRevision;
  const local = item.payload.product;
  if (!local || typeof local !== "object") return null;
  const localProduct = local as Product;
  const remoteUpdatedAt = remote.updatedAt;
  const remoteMillis = typeof remoteUpdatedAt === "number"
    ? remoteUpdatedAt
    : typeof remoteUpdatedAt === "object" && remoteUpdatedAt !== null && "_seconds" in remoteUpdatedAt
      ? Number((remoteUpdatedAt as { _seconds: number })._seconds) * 1000
      : 0;
  const baseMillis = typeof baseUpdatedAt === "number" ? baseUpdatedAt : 0;
  const remoteRevision = typeof remote.revision === "number" ? remote.revision : 1;
  if (typeof baseRevision === "number" ? remoteRevision !== baseRevision : remoteMillis > baseMillis) {
    return { conflict: true, local: localProduct, remote, reason: "The cloud product was modified after this device's base version." };
  }
  return { conflict: false, local: localProduct, remote };
}

export async function recordSyncConflict(conflict: Omit<SyncConflict, "createdAt" | "status">): Promise<void> {
  await openDexieDatabase();
  const record: SyncConflict = { ...conflict, status: "unresolved", createdAt: Date.now() };
  await dexieDb.syncConflicts.put(record);
}

export async function getUnresolvedConflicts(userId?: string): Promise<SyncConflict[]> {
  await openDexieDatabase();
  const rows = await dexieDb.syncConflicts.where("status").equals("unresolved").toArray();
  return rows.filter((item) => !userId || item.userId === userId || item.userId === "legacy-migration").sort((a, b) => b.createdAt - a.createdAt);
}

export async function resolveSyncConflict(conflictId: string): Promise<void> {
  await openDexieDatabase();
  await dexieDb.syncConflicts.update(conflictId, { status: "resolved", resolvedAt: Date.now() });
}
