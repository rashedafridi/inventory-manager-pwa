import { dexieDb, openDexieDatabase }from "@/lib/dexie/db";;
import { getFailedOperations, getQueueCount, releaseAuthenticationFailures, retryOperation } from "./queue";
import { QueueProcessor, type QueueProcessingResult } from "./processor";
import { FirestoreQueueAdapter } from "./firestore-adapter";
import { pullRemoteChanges } from "./firestore-pull";
import { updateSyncStatus } from "./status-store";
import { getUnresolvedConflicts } from "./conflict-resolver";
import { log } from "@/utils/log";
export interface SyncRunSummary extends QueueProcessingResult {
  conflicts: number;
  pulled: { products: number; batches: number; transactions: number };
}

let activeSync: Promise<SyncRunSummary> | null = null;
// This is an important architectural relationship:
// - QueueProcessor decides which operations to execute and manages their lifecycle.
// - FirestoreQueueAdapter knows how to communicate with the application's Firebase-backed server API.
// - The processor does not need to know the details of Firestore.
// The processor is transport-agnostic; the adapter supplies the transport.
const processor = new QueueProcessor({
  handler: new FirestoreQueueAdapter(),
  onProgress: (progress) => updateSyncStatus({ syncing: true, progress, authenticationRequired: false }),
});

export function pauseSynchronization(): void { processor.pause(); }
export function resumeSynchronization(): void { processor.resume(); }

/** Shared entry point for manual and automatic synchronization. */
export function runSyncEngine(userId: string): Promise<SyncRunSummary> {
  if (activeSync) return activeSync;
  activeSync = run(userId).finally(() => { activeSync = null; });
  return activeSync;
}

async function run(userId: string): Promise<SyncRunSummary> {
  if (!userId.trim()) throw new Error("An authenticated user is required for synchronization.");
  try {
    await openDexieDatabase();
    const previousSync = await dexieDb.syncMetadata.get("lastSuccessfulSyncAt");
    if (typeof previousSync?.value === "number") updateSyncStatus({ lastSuccessfulSyncAt: previousSync.value });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to open local synchronization storage.";
    updateSyncStatus({ syncing: false, error: message });
    throw error;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    updateSyncStatus({ online: false, syncing: false, error: "You are offline. Changes remain safely stored on this device." });
    const counts = await getQueueCount(userId);
    const conflicts = await getUnresolvedConflicts(userId);
    return { successful: 0, failed: counts.failed, skipped: 0, pending: counts.pending + counts.processing, processed: 0, paused: true, authenticationRequired: false, conflicts: conflicts.length, pulled: { products: 0, batches: 0, transactions: 0 } };
  }

  updateSyncStatus({ online: true, syncing: true, error: null, authenticationRequired: false, result: null });
  try {
    // This allows previously authentication-blocked operations to return to the pending state after the user has authenticated again.
    await releaseAuthenticationFailures(userId);
    
    const queueResult = await processor.process(userId); // start syncing in batch src/lib/sync/processor.ts -> process
    if (queueResult.authenticationRequired) {
      updateSyncStatus({ syncing: false, authenticationRequired: true, error: "Sign in again to continue synchronization." });
    }
    log.log('queueResult ----------------:>> ', queueResult);
    const pulled = queueResult.authenticationRequired ? { products: 0, batches: 0, transactions: 0 } : await pullRemoteChanges(); // Engine downloads remote changes src/lib/sync/firestore-pull.ts → pullRemoteChanges()
    const [counts, conflicts] = await Promise.all([getQueueCount(userId), getUnresolvedConflicts(userId)]);
    const summary: SyncRunSummary = { ...queueResult, failed: counts.failed, pending: counts.pending + counts.processing, conflicts: conflicts.length, pulled };
    const now = Date.now();
    if (!queueResult.authenticationRequired) {
      const fullySynchronized = counts.failed === 0 && summary.pending === 0 && conflicts.length === 0;
      if (fullySynchronized) await dexieDb.syncMetadata.put({ key: "lastSuccessfulSyncAt", value: now, updatedAt: now });
      updateSyncStatus({ ...(fullySynchronized ? { lastSuccessfulSyncAt: now } : {}), syncing: false, authenticationRequired: false, error: null, result: summary, progress: null });
    } else {
      updateSyncStatus({ syncing: false, result: summary, progress: null });
    }
    return summary;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Synchronization failed.";
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
    const authenticationRequired = code === "unauthenticated" || code.includes("auth/");
    updateSyncStatus({ syncing: false, authenticationRequired, error: message, progress: null });
    throw error;
  }
}


/** Explicit user action for retrying retained failed operations. */
export async function retryFailedSyncOperations(userId: string): Promise<SyncRunSummary> {
  const failed = await getFailedOperations(500, userId);
  for (const item of failed) {
    if (item.userId === userId) await retryOperation(item.id);
  }
  return runSyncEngine(userId);
}
