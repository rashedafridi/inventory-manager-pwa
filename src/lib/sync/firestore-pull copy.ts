import type { LocalProduct } from "../../../types/local-database";
import type { StockBatch, StockTransaction, SyncQueueItem } from "../../../types/inventory";
import { initializeFirebaseAuth } from "@/lib/firebase/client";
import { dexieDb, openDexieDatabase } from "../db/dexie";

interface PullPage<T> { docs: T[]; nextCursor: string | null; }
interface PullResponse {
  products: PullPage<Record<string, unknown>>;
  batches: PullPage<StockBatch>;
  transactions: PullPage<StockTransaction>;
}

async function token(): Promise<string> {
  const auth = await initializeFirebaseAuth();
  if (!auth.currentUser) throw Object.assign(new Error("Sign in to download cloud changes."), { code: "unauthenticated" });
  return auth.currentUser.getIdToken();
}

function hasPendingProductOperation(queue: SyncQueueItem[], productId: string): boolean {
  return queue.some((item) => item.entityType === "product" && item.entityId === productId && item.status !== "synced" && item.status !== "completed");
}

function queueReferencesProduct(item: SyncQueueItem, productId: string): boolean {
  if (item.entityType !== "stock_transaction" || item.status === "synced" || item.status === "completed") return false;
  if (item.payload.productId === productId) return true;
  const batch = item.payload.batch;
  if (batch && typeof batch === "object" && "productId" in batch && batch.productId === productId) return true;
  const updatedBatch = item.payload.updatedBatch;
  if (updatedBatch && typeof updatedBatch === "object" && "productId" in updatedBatch && updatedBatch.productId === productId) return true;
  const allocations = item.payload.allocations;
  return Array.isArray(allocations) && allocations.some((entry) => {
    if (!entry || typeof entry !== "object" || !("transaction" in entry)) return false;
    const transaction = entry.transaction;
    return Boolean(transaction && typeof transaction === "object" && "productId" in transaction && transaction.productId === productId);
  });
}

function queueReferencesBatch(item: SyncQueueItem, batchId: string, productId: string): boolean {
  if (item.status === "synced" || item.status === "completed") return false;
  if (item.entityId === batchId) return true;
  if (item.payload.productId === productId) return true;
  const batch = item.payload.batch;
  if (batch && typeof batch === "object" && "id" in batch && batch.id === batchId) return true;
  const updatedBatch = item.payload.updatedBatch;
  if (updatedBatch && typeof updatedBatch === "object" && "id" in updatedBatch && updatedBatch.id === batchId) return true;
  const allocations = item.payload.allocations;
  return Array.isArray(allocations) && allocations.some((entry) => entry && typeof entry === "object" && "batchId" in entry && entry.batchId === batchId);
}

/** Downloads paginated cloud records without replacing local records with pending edits. */
export async function pullRemoteChanges(): Promise<{ products: number; batches: number; transactions: number }> {
  await openDexieDatabase();
  const accessToken = await token();
  console.log('accessToken :>> ', accessToken);
  let productsCursor: string | null = null;
  let batchesCursor: string | null = null;
  let transactionsCursor: string | null = null;
  let productsDone = false;
  let batchesDone = false;
  let transactionsDone = false;
  const totals = { products: 0, batches: 0, transactions: 0 };
  let more = true;

  while (more) {
    const params = new URLSearchParams();
    if (productsCursor) params.set("productsCursor", productsCursor);
    if (batchesCursor) params.set("batchesCursor", batchesCursor);
    if (transactionsCursor) params.set("transactionsCursor", transactionsCursor);
    if (productsDone) params.set("productsDone", "1");
    if (batchesDone) params.set("batchesDone", "1");
    if (transactionsDone) params.set("transactionsDone", "1");
    const response = await fetch(`/api/sync/pull?${params.toString()}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log("what hapens---------------------------------------------------------------------");
    const body: unknown = await response.json().catch(() => ({}));
    if (!response.ok) {
      const data = body && typeof body === "object" ? body as Record<string, unknown> : {};
      throw Object.assign(new Error(typeof data.error === "string" ? data.error : "Unable to download cloud changes."), { code: data.code ?? "unavailable" });
    }
    console.log('body -----------------------------------------------:>> ', body);
    const page = body as PullResponse;
    const queue = await dexieDb.syncQueue.toArray();

    await dexieDb.transaction("rw", dexieDb.products, dexieDb.stockBatches, dexieDb.stockTransactions, async () => {
      for (const raw of page.products.docs) {
        console.log('row -------------:>> ', raw );
        const id = String(raw.id ?? "");
        if (!id || hasPendingProductOperation(queue, id)) continue;
        const current = await dexieDb.products.get(id);
        const product = {
          ...raw,
          id,
          name: String(raw.name ?? ""),
          nameLowercase: String(raw.nameLowercase ?? raw.name ?? "").toLocaleLowerCase(),
          sku: String(raw.sku ?? ""),
          unit: String(raw.unit ?? "piece"),
          lowStockThreshold: Number(raw.lowStockThreshold ?? 0),
          createdBy: String(raw.createdBy ?? ""),
          updatedBy: String(raw.updatedBy ?? ""),
          createdAt: Number(raw.createdAt ?? 0),
          updatedAt: Number(raw.updatedAt ?? 0),
          revision: Number(raw.revision ?? 1),
          totalStock: current && queue.some((item) => queueReferencesProduct(item, id)) ? current.totalStock ?? Number(raw.totalStock ?? 0) : Number(raw.totalStock ?? 0),
          isDeleted: raw.isDeleted === true ? 1 : 0,
          cachedAt: Date.now(),
          ...(current?.legacyQuantity !== undefined ? { legacyQuantity: current.legacyQuantity } : {}),
          ...(current?.legacyExpiryDate ? { legacyExpiryDate: current.legacyExpiryDate } : {}),
          ...(current?.legacyManufactureDate ? { legacyManufactureDate: current.legacyManufactureDate } : {}),
          ...(current?.legacyPrice !== undefined ? { legacyPrice: current.legacyPrice } : {}),
          ...(current?.legacyBuyingPrice !== undefined ? { legacyBuyingPrice: current.legacyBuyingPrice } : {}),
        } as LocalProduct;
        if (!current || (product.revision ?? 1) >= (current.revision ?? 1)) await dexieDb.products.put(product);
        totals.products++;
      }
      for (const batch of page.batches.docs) {
        if (queue.some((item) => queueReferencesBatch(item, batch.id, batch.productId))) continue;
        const current = await dexieDb.stockBatches.get(batch.id);
        if (!current || batch.updatedAt >= current.updatedAt) await dexieDb.stockBatches.put(batch);
        totals.batches++;
      }
      for (const transaction of page.transactions.docs) {
        if (!(await dexieDb.stockTransactions.get(transaction.id))) {
          await dexieDb.stockTransactions.add(transaction);
          totals.transactions++;
        }
      }
    });

    productsCursor = page.products.nextCursor;
    batchesCursor = page.batches.nextCursor;
    transactionsCursor = page.transactions.nextCursor;
    productsDone = !productsCursor;
    batchesDone = !batchesCursor;
    transactionsDone = !transactionsCursor;
    more = !(productsDone && batchesDone && transactionsDone);
  }
  await dexieDb.syncMetadata.put({ key: "lastSuccessfulPullAt", value: Date.now(), updatedAt: Date.now() });
  return totals;
}
