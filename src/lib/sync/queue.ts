import type {
  SyncEntityType,
  SyncOperationType,
  SyncQueueItem,
  SyncStatus,
  SyncFailureKind,
} from "../../../types/inventory";
import { dexieDb, openDexieDatabase } from "@/lib/dexie/db";;
import { notifySyncQueueChanged } from "./events";

const DEFAULT_MAX_RETRIES = 8;
const DEFAULT_STALE_PROCESSING_MS = 5 * 60 * 1000;
const TERMINAL_SYNCED_STATUSES = new Set<SyncStatus>(["synced", "completed"]);

export class SyncQueueError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "SyncQueueError";
    this.cause = cause;
  }
}

export interface EnqueueInput {
  operationId: string;
  userId: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperationType;
  payload: Record<string, unknown>;
  dependsOnOperationIds?: string[];
  maxRetries?: number;
}

export interface QueueCount {
  pending: number;
  processing: number;
  synced: number;
  failed: number;
  total: number;
}

export interface RemoteSyncConfirmation {
  confirmed: true;
  remoteId?: string;
}

export interface QueueFailureDetails {
  failureKind?: SyncFailureKind;
  errorCode?: string;
}

function requireText(value: string, label: string): void {
  if (typeof value !== "string" || !value.trim()) {
    throw new SyncQueueError(`${label} is required.`);
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

function sameEnqueueRequest(existing: SyncQueueItem, input: EnqueueInput): boolean {
  return existing.userId === input.userId &&
    existing.entityType === input.entityType &&
    existing.entityId === input.entityId &&
    existing.operation === input.operation &&
    stableJson(existing.payload) === stableJson(input.payload) &&
    stableJson(existing.dependsOnOperationIds ?? []) === stableJson(input.dependsOnOperationIds ?? []);
}

function getPayloadString(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === "string" ? value : undefined;
}

function getStockBatchIds(item: SyncQueueItem): string[] {
  const ids = new Set<string>();
  const directBatchId = getPayloadString(item.payload, "batchId");
  if (directBatchId) ids.add(directBatchId);
  const batch = item.payload.batch;
  if (batch && typeof batch === "object" && "id" in batch && typeof batch.id === "string") ids.add(batch.id);
  const updatedBatch = item.payload.updatedBatch;
  if (updatedBatch && typeof updatedBatch === "object" && "id" in updatedBatch && typeof updatedBatch.id === "string") ids.add(updatedBatch.id);
  const allocations = item.payload.allocations;
  if (Array.isArray(allocations)) {
    for (const allocation of allocations) {
      if (allocation && typeof allocation === "object" && "batchId" in allocation && typeof allocation.batchId === "string") {
        ids.add(allocation.batchId);
      }
    }
  }
  return [...ids];
}

function getStockProductId(item: SyncQueueItem): string | undefined {
  const allocationProduct = Array.isArray(item.payload.allocations)
    ? item.payload.allocations.find((entry) => entry && typeof entry === "object" && "updatedBatch" in entry &&
        entry.updatedBatch && typeof entry.updatedBatch === "object" && "productId" in entry.updatedBatch &&
        typeof entry.updatedBatch.productId === "string")
    : undefined;
  const allocationProductId = allocationProduct && typeof allocationProduct === "object" && "updatedBatch" in allocationProduct &&
    allocationProduct.updatedBatch && typeof allocationProduct.updatedBatch === "object" && "productId" in allocationProduct.updatedBatch
      ? String(allocationProduct.updatedBatch.productId) : undefined;
  const batchProductId = item.payload.batch && typeof item.payload.batch === "object" && "productId" in item.payload.batch && typeof item.payload.batch.productId === "string" ? item.payload.batch.productId : undefined;
  const updatedBatchProductId = item.payload.updatedBatch && typeof item.payload.updatedBatch === "object" && "productId" in item.payload.updatedBatch && typeof item.payload.updatedBatch.productId === "string" ? item.payload.updatedBatch.productId : undefined;
  return getPayloadString(item.payload, "productId") ?? allocationProductId ?? batchProductId ?? updatedBatchProductId;
}

function dependencyIds(item: SyncQueueItem, all: SyncQueueItem[]): string[] {
  const dependencies = new Set(item.dependsOnOperationIds ?? []);
  if (item.entityType === "product") {
    for (const candidate of all) {
      const candidatePrecedes = candidate.createdAt < item.createdAt ||
        (candidate.createdAt === item.createdAt && candidate.id.localeCompare(item.id) < 0);
      if (candidatePrecedes && candidate.entityType === "product" && candidate.entityId === item.entityId) dependencies.add(candidate.id);
      if (item.operation === "delete" && candidatePrecedes && candidate.entityType === "stock_transaction" && getStockProductId(candidate) === item.entityId) dependencies.add(candidate.id);
    }
    return [...dependencies];
  }
  if (item.entityType !== "stock_transaction") return [...dependencies];

  const productId = getStockProductId(item);
  const batchIds = getStockBatchIds(item);
  for (const candidate of all) {
    if (candidate.id === item.id) continue;
    // Product and batch prerequisites block stock even if their queue record was
    // added later than the stock record (for example, during recovery/import).
    // A product creation is always a prerequisite; an earlier deletion must
    // finish before a later stock movement is attempted.
    const candidatePrecedes = candidate.createdAt < item.createdAt ||
      (candidate.createdAt === item.createdAt && candidate.id.localeCompare(item.id) < 0);
    if (candidate.entityType === "product" && productId && candidate.entityId === productId &&
      (candidate.operation === "create" || (candidate.operation === "delete" && candidatePrecedes))) dependencies.add(candidate.id);
    if (candidate.entityType === "stock_batch" && batchIds.includes(candidate.entityId)) dependencies.add(candidate.id);
    // Preserve earlier per-product stock operation order without holding up
    // unrelated products. Timestamp + ID gives deterministic tie-breaking.
    if (candidatePrecedes && candidate.entityType === "stock_transaction" && productId &&
      getStockProductId(candidate) === productId) dependencies.add(candidate.id);
  }
  return [...dependencies];
}

/** Inserts one stable queue operation. Repeated identical enqueue calls return the existing row. */
export async function enqueue(input: EnqueueInput): Promise<SyncQueueItem> {
  requireText(input.operationId, "Operation ID");
  requireText(input.userId, "User ID");
  requireText(input.entityId, "Entity ID");
  if (!input.payload || typeof input.payload !== "object" || Array.isArray(input.payload)) {
    throw new SyncQueueError("Operation payload must be an object.");
  }
  if (input.dependsOnOperationIds?.includes(input.operationId)) {
    throw new SyncQueueError("An operation cannot depend on itself.");
  }
  if (input.maxRetries !== undefined && (!Number.isInteger(input.maxRetries) || input.maxRetries < 0)) {
    throw new SyncQueueError("Maximum retries must be a non-negative integer.");
  }

  try {
    await openDexieDatabase();
    return await dexieDb.transaction("rw", dexieDb.syncQueue, async () => {
      const existing = await dexieDb.syncQueue.get(input.operationId);
      if (existing) {
        if (!sameEnqueueRequest(existing, input)) {
          throw new SyncQueueError(`Operation ID "${input.operationId}" is already used by a different operation.`);
        }
        return existing;
      }
      const now = Date.now();
      const record: SyncQueueItem = {
        id: input.operationId.trim(),
        userId: input.userId.trim(),
        entityType: input.entityType,
        entityId: input.entityId.trim(),
        operation: input.operation,
        payload: input.payload,
        status: "pending",
        retryCount: 0,
        maxRetries: input.maxRetries ?? DEFAULT_MAX_RETRIES,
        createdAt: now,
        updatedAt: now,
        nextRetryAt: null,
        lastError: null,
        completedAt: null,
        dependsOnOperationIds: input.dependsOnOperationIds ? [...new Set(input.dependsOnOperationIds)] : [],
        processingStartedAt: null,
      };
      await dexieDb.syncQueue.add(record);
      notifySyncQueueChanged();
      return record;
    });
  } catch (error) {
    if (error instanceof SyncQueueError) throw error;
    throw new SyncQueueError("Unable to enqueue the local operation.", error);
  }
}

/** Returns eligible pending work in creation order; unresolved dependencies are skipped. */
export async function getPendingOperations(limit = 100, userId?: string): Promise<SyncQueueItem[]> {
  if (!Number.isInteger(limit) || limit < 1) throw new SyncQueueError("Pending operation limit must be a positive integer.");
  try {
    await openDexieDatabase();
    const all = await dexieDb.syncQueue.toArray();
    const ordered = all.filter((item) => item.status === "pending" && (!userId || item.userId === userId) && (!item.nextRetryAt || item.nextRetryAt <= Date.now()))
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    const eligible: SyncQueueItem[] = [];
    for (const item of ordered) {
      const dependencies = dependencyIds(item, all);
      const unresolved = dependencies.some((id) => {
        const dependency = all.find((candidate) => candidate.id === id);
        return !dependency || !TERMINAL_SYNCED_STATUSES.has(dependency.status);
      });
      if (!unresolved) eligible.push(item);
      if (eligible.length >= limit) break;
    }
    return eligible;
  } catch (error) {
    throw new SyncQueueError("Unable to retrieve pending operations.", error);
  }
}

export async function getOperationById(operationId: string): Promise<SyncQueueItem | undefined> {
  requireText(operationId, "Operation ID");
  await openDexieDatabase();
  return dexieDb.syncQueue.get(operationId);
}

export async function markProcessing(operationId: string): Promise<SyncQueueItem> {
  requireText(operationId, "Operation ID");
  try {
    await openDexieDatabase();
    return await dexieDb.transaction("rw", dexieDb.syncQueue, async () => {
      const item = await dexieDb.syncQueue.get(operationId);
      if (!item) throw new SyncQueueError(`Queue operation "${operationId}" was not found.`);
      if (item.status !== "pending") throw new SyncQueueError(`Only pending operations can be processed (current status: ${item.status}).`);
      const now = Date.now();
      const updated = { ...item, status: "processing" as const, processingStartedAt: now, leaseId: null, leaseExpiresAt: null, updatedAt: now };
      await dexieDb.syncQueue.put(updated);
      return updated;
    });
  } catch (error) {
    if (error instanceof SyncQueueError) throw error;
    throw new SyncQueueError("Unable to mark operation as processing.", error);
  }
}

/** Atomically claims an operation in IndexedDB; read-write transactions serialize across tabs. */
export async function claimOperation(operationId: string, leaseDurationMs = 60_000, userId?: string): Promise<SyncQueueItem | null> {
  requireText(operationId, "Operation ID");
  if (!Number.isFinite(leaseDurationMs) || leaseDurationMs < 5_000) throw new SyncQueueError("Lease duration must be at least five seconds.");
  await openDexieDatabase();
  return dexieDb.transaction("rw", dexieDb.syncQueue, async () => {
    const item = await dexieDb.syncQueue.get(operationId);
    const now = Date.now();
    if (!item || (userId && item.userId !== userId) || item.status !== "pending" || (item.nextRetryAt != null && item.nextRetryAt > now)) return null;
    const leaseId = globalThis.crypto?.randomUUID?.() ?? `${now}-${Math.random().toString(36).slice(2)}`;
    const claimed: SyncQueueItem = { ...item, status: "processing", processingStartedAt: now, leaseId, leaseExpiresAt: now + leaseDurationMs, updatedAt: now };
    await dexieDb.syncQueue.put(claimed);
    return claimed;
  });
}

/** Requires an explicit positive remote confirmation; local completion alone is insufficient. */
export async function markSynced(operationId: string, confirmation: RemoteSyncConfirmation, leaseId?: string): Promise<SyncQueueItem> {
  requireText(operationId, "Operation ID");
  if (!confirmation || confirmation.confirmed !== true) {
    throw new SyncQueueError("A positive remote-system confirmation is required before marking an operation synced.");
  }
  try {
    await openDexieDatabase();
    return await dexieDb.transaction("rw", dexieDb.syncQueue, async () => {
      const item = await dexieDb.syncQueue.get(operationId);
      if (!item) throw new SyncQueueError(`Queue operation "${operationId}" was not found.`);
      if (item.status !== "processing") throw new SyncQueueError("Only processing operations can be marked synced.");
      if (item.leaseId && item.leaseId !== leaseId) throw new SyncQueueError("The processing lease is no longer owned by this worker.");
      const now = Date.now();
      const updated: SyncQueueItem = {
        ...item,
        status: "synced",
        updatedAt: now,
        completedAt: now,
        processingStartedAt: null,
        leaseId: null,
        leaseExpiresAt: null,
        failureKind: null,
        errorCode: null,
        lastError: null,
        nextRetryAt: null,
        remoteId: confirmation.remoteId ?? item.remoteId ?? null,
      };
      await dexieDb.syncQueue.put(updated);
      return updated;
    });
  } catch (error) {
    if (error instanceof SyncQueueError) throw error;
    throw new SyncQueueError("Unable to mark operation as synced.", error);
  }
}

export async function markFailed(operationId: string, error: unknown, nextRetryAt: number | null = null, details: QueueFailureDetails = {}, leaseId?: string): Promise<SyncQueueItem> {
  requireText(operationId, "Operation ID");
  if (nextRetryAt !== null && (!Number.isFinite(nextRetryAt) || nextRetryAt < 0)) {
    throw new SyncQueueError("Next retry time must be a valid timestamp or null.");
  }
  const message = error instanceof Error ? error.message : String(error ?? "Unknown synchronization error");
  try {
    await openDexieDatabase();
    return await dexieDb.transaction("rw", dexieDb.syncQueue, async () => {
      const item = await dexieDb.syncQueue.get(operationId);
      if (!item) throw new SyncQueueError(`Queue operation "${operationId}" was not found.`);
      if (item.status !== "processing") throw new SyncQueueError("Only processing operations can be marked failed.");
      if (item.leaseId && item.leaseId !== leaseId) throw new SyncQueueError("The processing lease is no longer owned by this worker.");
      const now = Date.now();
      const updated: SyncQueueItem = {
        ...item,
        status: "failed",
        retryCount: item.retryCount + 1,
        updatedAt: now,
        processingStartedAt: null,
        leaseId: null,
        leaseExpiresAt: null,
        failureKind: details.failureKind ?? "unknown",
        errorCode: details.errorCode ?? null,
        lastError: message,
        nextRetryAt: nextRetryAt ?? null,
      };
      await dexieDb.syncQueue.put(updated);
      return updated;
    });
  } catch (caught) {
    if (caught instanceof SyncQueueError) throw caught;
    throw new SyncQueueError("Unable to mark operation as failed.", caught);
  }
}

/** Requeues processing records whose processing lease is older than staleAfterMs. */
export async function resetStaleProcessing(staleAfterMs = DEFAULT_STALE_PROCESSING_MS): Promise<number> {
  if (!Number.isFinite(staleAfterMs) || staleAfterMs < 0) throw new SyncQueueError("Stale processing threshold must be non-negative.");
  try {
    await openDexieDatabase();
    return await dexieDb.transaction("rw", dexieDb.syncQueue, async () => {
      const now = Date.now();
      const stale = await dexieDb.syncQueue.where("status").equals("processing").toArray();
      const updates = stale.filter((item) => item.leaseExpiresAt != null ? item.leaseExpiresAt <= now : (item.processingStartedAt ?? item.updatedAt) <= now - staleAfterMs)
        .map((item) => ({ ...item, status: "pending" as const, processingStartedAt: null, leaseId: null, leaseExpiresAt: null, updatedAt: now, lastError: item.lastError ?? "Recovered after interrupted processing." }));
      if (updates.length) await dexieDb.syncQueue.bulkPut(updates);
      return updates.length;
    });
  } catch (error) {
    throw new SyncQueueError("Unable to recover stale processing operations.", error);
  }
}

/** Moves due transient failures back to pending without deleting or changing operation IDs. */
export async function releaseDueRetries(now = Date.now(), userId?: string): Promise<number> {
  await openDexieDatabase();
  return dexieDb.transaction("rw", dexieDb.syncQueue, async () => {
    const failed = await dexieDb.syncQueue.where("status").equals("failed").toArray();
    const due = failed.filter((item) => (!userId || item.userId === userId) && item.failureKind === "temporary" && item.retryCount < item.maxRetries && item.nextRetryAt != null && item.nextRetryAt <= now);
    for (const item of due) await dexieDb.syncQueue.update(item.id, { status: "pending", nextRetryAt: null, updatedAt: now, lastError: null });
    return due.length;
  });
}

export async function getNextRetryAt(userId?: string): Promise<number | null> {
  await openDexieDatabase();
  const failed = await dexieDb.syncQueue.where("status").equals("failed").toArray();
  const times = failed.filter((item) => (!userId || item.userId === userId) && item.failureKind === "temporary" && item.retryCount < item.maxRetries && item.nextRetryAt != null).map((item) => item.nextRetryAt as number);
  return times.length ? Math.min(...times) : null;
}

/** Requeues authentication-blocked work after the Firebase auth listener reports a restored session. */
export async function releaseAuthenticationFailures(userId?: string): Promise<number> {
  await openDexieDatabase();
  return dexieDb.transaction("rw", dexieDb.syncQueue, async () => {
    const failed = await dexieDb.syncQueue.where("status").equals("failed").toArray();
    const blocked = failed.filter((item) => (!userId || item.userId === userId) && item.failureKind === "authentication");
    const now = Date.now();
    for (const item of blocked) await dexieDb.syncQueue.update(item.id, { status: "pending", nextRetryAt: null, failureKind: null, errorCode: null, lastError: null, updatedAt: now });
    return blocked.length;
  });
}

export async function getQueueCount(userId?: string): Promise<QueueCount> {
  await openDexieDatabase();
  const rows = await dexieDb.syncQueue.toArray();
  const all = userId ? rows.filter((item) => item.userId === userId) : rows;
  const count = (status: SyncStatus) => all.filter((item) => item.status === status).length;
  const synced = count("synced") + count("completed");
  return { pending: count("pending"), processing: count("processing"), synced, failed: count("failed"), total: all.length };
}

export async function getFailedOperations(limit = 100, userId?: string): Promise<SyncQueueItem[]> {
  if (!Number.isInteger(limit) || limit < 1) throw new SyncQueueError("Failed operation limit must be a positive integer.");
  await openDexieDatabase();
  return (await dexieDb.syncQueue.where("status").equals("failed").toArray())
    .filter((item) => !userId || item.userId === userId)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)).slice(0, limit);
}

/** Retries the same failed operation ID; this function does not schedule or execute retries. */
export async function retryOperation(operationId: string): Promise<SyncQueueItem> {
  requireText(operationId, "Operation ID");
  try {
    await openDexieDatabase();
    return await dexieDb.transaction("rw", dexieDb.syncQueue, async () => {
      const item = await dexieDb.syncQueue.get(operationId);
      if (!item) throw new SyncQueueError(`Queue operation "${operationId}" was not found.`);
      if (item.status !== "failed") throw new SyncQueueError("Only failed operations can be retried.");
      const now = Date.now();
      const updated = { ...item, status: "pending" as const, updatedAt: now, nextRetryAt: null, processingStartedAt: null, leaseId: null, leaseExpiresAt: null, failureKind: null, errorCode: null, lastError: null };
      await dexieDb.syncQueue.put(updated);
      notifySyncQueueChanged();
      return updated;
    });
  } catch (error) {
    if (error instanceof SyncQueueError) throw error;
    throw new SyncQueueError("Unable to retry queue operation.", error);
  }
}
