import type { StockBatch, SyncQueueItem } from "@/typesAndConst/inventory";;
import {
  claimOperation,
  getPendingOperations,
  getQueueCount,
  markFailed,
  markSynced,
  releaseDueRetries,
  resetStaleProcessing,
  type RemoteSyncConfirmation,
} from "./queue";
import { calculateNextRetryAt, classifySyncError } from "./retry-policy";
import { recordSyncConflict } from "./conflict-resolver";
import { dexieDb, openDexieDatabase } from "@/lib/dexie/db";

export interface QueueOperationHandler {
  execute(operation: SyncQueueItem): Promise<RemoteSyncConfirmation>;
}

export interface QueueProgress {
  processed: number;
  total: number;
  currentOperationId: string | null;
  successful: number;
  failed: number;
  skipped: number;
  paused: boolean;
}

export interface QueueProcessingResult {
  successful: number;
  failed: number;
  skipped: number;
  pending: number;
  processed: number;
  paused: boolean;
  authenticationRequired: boolean;
}

function timestampValue(value: unknown, fallback: number): number {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "toMillis" in value && typeof value.toMillis === "function") return value.toMillis();
  if (value && typeof value === "object" && "_seconds" in value) return Number(value._seconds) * 1000;
  if (value && typeof value === "object" && "seconds" in value) return Number(value.seconds) * 1000;
  return fallback;
}

function getProductIdFromPayload(payload: Record<string, unknown>): string | null {
  if (typeof payload.productId === "string") return payload.productId;
  for (const key of ["batch", "updatedBatch"]) {
    const batch = payload[key];
    if (batch && typeof batch === "object" && "productId" in batch && typeof batch.productId === "string") return batch.productId;
  }
  if (Array.isArray(payload.allocations)) {
    for (const allocation of payload.allocations) {
      if (!allocation || typeof allocation !== "object" || !("transaction" in allocation)) continue;
      const transaction = allocation.transaction;
      if (transaction && typeof transaction === "object" && "productId" in transaction && typeof transaction.productId === "string") return transaction.productId;
    }
  }
  return null;
}

export interface QueueProcessorOptions {
  handler: QueueOperationHandler;
  batchSize?: number;
  leaseDurationMs?: number;
  onProgress?: (progress: QueueProgress) => void;
}

let activeRun: Promise<QueueProcessingResult> | null = null;
let pauseRequested = false;

/** Queue orchestration is transport-agnostic; Firebase is supplied as a handler. */
export class QueueProcessor {
  private readonly batchSize: number;
  private readonly leaseDurationMs: number;

  constructor(private readonly options: QueueProcessorOptions) {
    this.batchSize = options.batchSize ?? 25;
    this.leaseDurationMs = options.leaseDurationMs ?? 90_000;
  }

  pause(): void { pauseRequested = true; }
  resume(): void { pauseRequested = false; }

  process(userId?: string): Promise<QueueProcessingResult> {
    if (activeRun) return activeRun;
    pauseRequested = false;
    activeRun = this.processInternal(userId).finally(() => { activeRun = null; });
    return activeRun;
  }

  private async processInternal(userId?: string): Promise<QueueProcessingResult> {
    // If an earlier application instance crashed while processing an operation, expired processing leases can be recovered. Recover interrupted operations
    await resetStaleProcessing(this.leaseDurationMs);
    // Previously failed temporary operations whose retry time has arrived are returned to pending.
    await releaseDueRetries(Date.now(), userId);
    const initial = await getQueueCount(userId);
    let successful = 0;
    let failed = 0;
    let skipped = 0;
    let processed = 0;
    let authenticationRequired = false;
    const total = initial.pending + initial.failed;

    const emit = (currentOperationId: string | null) => this.options.onProgress?.({
      processed, total, currentOperationId, successful, failed, skipped, paused: pauseRequested,
    });

    while (!pauseRequested) {
      //src/lib/sync/queue.ts → getPendingOperations()
      // The queue function:
      // 1. Reads queue records from IndexedDB.
      // 2. Filters for the specified user's pending operations.
      // 3. Excludes operations whose nextRetryAt is still in the future.
      // 4. Sorts operations by creation time.
      // 5. Checks operation dependencies.
      // 6. Returns eligible operations.
      const candidates = await getPendingOperations(this.batchSize, userId);
      if (!candidates.length) break;
      let claimedAny = false;

      for (const candidate of candidates) {
        if (pauseRequested) break;
        // select the task
        const claimed = await claimOperation(candidate.id, this.leaseDurationMs, userId);
        if (!claimed) { skipped++; continue; }
        claimedAny = true;
        emit(claimed.id);
        try {
          // Execute the claimed operation product update is done here
          // Because the engine was initialized with new FirestoreQueueAdapter(), this calls:
          // src/lib/sync/firestore-adapter.ts → execute()
          // The product operation is now ready to leave the browser.
          const confirmation = await this.options.handler.execute(claimed);
          await markSynced(claimed.id, confirmation, claimed.leaseId ?? undefined);
          successful++;
        } catch (error) {
          const classified = classifySyncError(error);
          const transport = typeof error === "object" && error !== null ? error as { conflictKind?: string; details?: Record<string, unknown> } : {};
          if (classified.kind === "conflict" && transport.conflictKind === "stock_rejected" && Array.isArray(transport.details?.remoteBatches)) {
            try {
              await openDexieDatabase();
              await dexieDb.transaction("rw", dexieDb.stockBatches, dexieDb.products, async () => {
                for (const rawBatch of transport.details?.remoteBatches as Array<Record<string, unknown>>) {
                  const batchId = typeof rawBatch.id === "string" ? rawBatch.id : "";
                  if (!batchId) continue;
                  const localBatch = await dexieDb.stockBatches.get(batchId);
                  if (typeof rawBatch.quantity === "number") {
                    const reconciled: StockBatch = {
                      ...(localBatch ?? {}),
                      ...rawBatch,
                      id: batchId,
                      productId: typeof rawBatch.productId === "string" ? rawBatch.productId : localBatch?.productId ?? "",
                      quantity: rawBatch.quantity,
                      createdAt: timestampValue(rawBatch.createdAt, localBatch?.createdAt ?? Date.now()),
                      updatedAt: timestampValue(rawBatch.updatedAt, Date.now()),
                    } as StockBatch;
                    await dexieDb.stockBatches.put(reconciled);
                  }
                }
                const productId = getProductIdFromPayload(claimed.payload);
                if (productId) {
                  const product = await dexieDb.products.get(productId);
                  if (product) {
                    const batches = await dexieDb.stockBatches.where("productId").equals(productId).toArray();
                    await dexieDb.products.update(productId, { totalStock: batches.reduce((total, batch) => total + batch.quantity, 0) });
                  }
                }
              });
            } catch (reconciliationError) {
              console.error("Unable to reconcile locally rejected stock batches:", reconciliationError);
            }
          }
          if (classified.kind === "conflict" || classified.kind === "permission" || classified.kind === "validation") {
            const kind = transport.conflictKind === "stock_rejected" ? "stock_rejected"
              : transport.conflictKind === "product_version" ? "product_version"
              : classified.kind === "permission" ? "permission"
              : classified.kind === "validation" ? "validation" : "unknown";
            try {
              await recordSyncConflict({
                id: claimed.id,
                userId: claimed.userId,
                operationId: claimed.id,
                entityType: claimed.entityType,
                entityId: claimed.entityId,
                kind,
                message: classified.message,
                localData: claimed.payload,
                remoteData: transport.details ?? null,
              });
            } catch (conflictStorageError) {
              // A conflict-store failure must not prevent the queue failure itself being retained.
              console.error("Unable to persist synchronization conflict details:", conflictStorageError);
            }
          }
          const nextRetryAt = classified.retryable && claimed.retryCount < claimed.maxRetries
            ? calculateNextRetryAt(claimed.retryCount + 1)
            : null;
          await markFailed(claimed.id, classified.message, nextRetryAt, {
            failureKind: classified.kind,
            errorCode: classified.code,
          }, claimed.leaseId ?? undefined);
          failed++;
          if (classified.requiresAuthentication) {
            authenticationRequired = true;
            pauseRequested = true;
            break;
          }
        }
        processed++;
        emit(null);
      }
      if (!claimedAny) break;
    }

    const finalCount = await getQueueCount(userId);
    const result = {
      successful,
      failed,
      skipped,
      pending: finalCount.pending + finalCount.processing,
      processed,
      paused: pauseRequested,
      authenticationRequired,
    };
    this.options.onProgress?.({
      processed, total, currentOperationId: null, successful, failed, skipped, paused: pauseRequested,
    });
    return result;
  }
}

export function isQueueProcessing(): boolean { return activeRun !== null; }
