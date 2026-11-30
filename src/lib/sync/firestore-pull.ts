import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  type DocumentData,
  type QueryConstraint,
} from "firebase/firestore";

import type { LocalProduct } from "@/typesAndConst/local-database";
import type {
  StockBatch,
  StockTransaction,
  SyncQueueItem,
} from "@/typesAndConst/inventory";

import { getDb, initializeFirebaseAuth } from "@/lib/firebase/client";
import { dexieDb, openDexieDatabase } from "@/lib/dexie/db";;

// --------------------------------------------------
// Configuration
// --------------------------------------------------

const PAGE_SIZE = 100;

interface PullPage<T> {
  docs: T[];
  nextCursor: string | null;
}

interface PullResponse {
  products: PullPage<Record<string, unknown>>;
  batches: PullPage<StockBatch>;
  transactions: PullPage<StockTransaction>;
}

interface PullResult {
  products: number;
  batches: number;
  transactions: number;
}

// --------------------------------------------------
// Error handling
// --------------------------------------------------

function createPullError(message: string, code: string) {
  return Object.assign(new Error(message), { code });
}

// --------------------------------------------------
// Firestore serialization
// --------------------------------------------------

function serialize(value: unknown): unknown {
  if (
    value &&
    typeof value === "object" &&
    "toMillis" in value &&
    typeof value.toMillis === "function"
  ) {
    return value.toMillis();
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (Array.isArray(value)) {
    return value.map(serialize);
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, serialize(item)]),
    );
  }

  return value;
}

// --------------------------------------------------
// Authentication
// --------------------------------------------------

async function authenticatePull(): Promise<string> {
  const auth = await initializeFirebaseAuth();
  const user = auth.currentUser;

  if (!user) {
    throw createPullError(
      "Sign in to download cloud changes.",
      "unauthenticated",
    );
  }

  // Check the user's active profile.
  // Firestore Security Rules must independently enforce this.
  try {
    const profileSnapshot = await getDoc(doc(getDb(), "users", user.uid));

    if (!profileSnapshot.exists() || profileSnapshot.data().isActive !== true) {
      throw createPullError(
        "Your account is inactive or unauthorized.",
        "permission-denied",
      );
    }
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "permission-denied"
    ) {
      throw error;
    }

    throw createPullError("Unable to verify your account.", "unauthenticated");
  }

  return user.uid;
}

// --------------------------------------------------
// Firestore pagination
// --------------------------------------------------

async function readPage<T>(
  collectionName: string,
  orderField: string,
  cursor: string | null,
): Promise<PullPage<T>> {
  const collectionRef = collection(getDb(), collectionName);

  const constraints: QueryConstraint[] = [
    orderBy(orderField),
    limit(PAGE_SIZE),
  ];

  if (cursor) {
    const cursorSnapshot = await getDoc(doc(getDb(), collectionName, cursor));

    if (!cursorSnapshot.exists()) {
      throw createPullError(
        `Pagination cursor ${cursor} no longer exists in ${collectionName}. Restart synchronization.`,
        "failed-precondition",
      );
    }

    constraints.splice(1, 0, startAfter(cursorSnapshot));
  }

  const pageQuery = query(collectionRef, ...constraints);

  const snapshot = await getDocs(pageQuery);

  const docs = snapshot.docs.map((item) => ({
    ...(serialize(item.data()) as Record<string, unknown>),
    id: item.id,
  })) as T[];

  return {
    docs,
    nextCursor:
      snapshot.size === PAGE_SIZE
        ? snapshot.docs[snapshot.docs.length - 1].id
        : null,
  };
}

// --------------------------------------------------
// Queue conflict protection
// --------------------------------------------------

function isPending(item: SyncQueueItem): boolean {
  return item.status !== "synced" && item.status !== "completed";
}

function hasPendingProductOperation(
  queue: SyncQueueItem[],
  productId: string,
): boolean {
  return queue.some(
    (item) =>
      item.entityType === "product" &&
      item.entityId === productId &&
      isPending(item),
  );
}

function queueReferencesProduct(
  item: SyncQueueItem,
  productId: string,
): boolean {
  if (item.entityType !== "stock_transaction" || !isPending(item)) {
    return false;
  }

  if (item.payload.productId === productId) {
    return true;
  }

  const batch = item.payload.batch;

  if (
    batch &&
    typeof batch === "object" &&
    "productId" in batch &&
    batch.productId === productId
  ) {
    return true;
  }

  const updatedBatch = item.payload.updatedBatch;

  if (
    updatedBatch &&
    typeof updatedBatch === "object" &&
    "productId" in updatedBatch &&
    updatedBatch.productId === productId
  ) {
    return true;
  }

  const allocations = item.payload.allocations;

  return (
    Array.isArray(allocations) &&
    allocations.some((entry) => {
      if (!entry || typeof entry !== "object" || !("transaction" in entry)) {
        return false;
      }

      const transaction = entry.transaction;

      return Boolean(
        transaction &&
        typeof transaction === "object" &&
        "productId" in transaction &&
        transaction.productId === productId,
      );
    })
  );
}

function queueReferencesBatch(
  item: SyncQueueItem,
  batchId: string,
  productId: string,
): boolean {
  if (!isPending(item)) {
    return false;
  }

  if (item.entityId === batchId) {
    return true;
  }

  if (
    item.entityType === "stock_transaction" &&
    item.payload.productId === productId
  ) {
    return true;
  }

  const batch = item.payload.batch;

  if (
    batch &&
    typeof batch === "object" &&
    "id" in batch &&
    batch.id === batchId
  ) {
    return true;
  }

  const updatedBatch = item.payload.updatedBatch;

  if (
    updatedBatch &&
    typeof updatedBatch === "object" &&
    "id" in updatedBatch &&
    updatedBatch.id === batchId
  ) {
    return true;
  }

  const allocations = item.payload.allocations;

  return (
    Array.isArray(allocations) &&
    allocations.some((entry) => {
      if (!entry || typeof entry !== "object") {
        return false;
      }

      if ("batchId" in entry && entry.batchId === batchId) {
        return true;
      }

      if ("transaction" in entry) {
        const transaction = entry.transaction;

        return Boolean(
          transaction &&
          typeof transaction === "object" &&
          "batchId" in transaction &&
          transaction.batchId === batchId,
        );
      }

      return false;
    })
  );
}

// --------------------------------------------------
// Product normalization
// --------------------------------------------------

function normalizeProduct(
  raw: Record<string, unknown>,
  current?: LocalProduct,
): LocalProduct {
  const id = String(raw.id ?? "");

  return {
    ...raw,

    id,

    name: String(raw.name ?? ""),
    nameLowercase: String(
      raw.nameLowercase ?? raw.name ?? "",
    ).toLocaleLowerCase(),

    sku: String(raw.sku ?? ""),
    unit: String(raw.unit ?? "piece"),

    lowStockThreshold: Number(raw.lowStockThreshold ?? 0),

    createdBy: String(raw.createdBy ?? ""),
    updatedBy: String(raw.updatedBy ?? ""),

    createdAt: Number(raw.createdAt ?? 0),
    updatedAt: Number(raw.updatedAt ?? 0),

    revision: Number(raw.revision ?? 1),

    totalStock: Number(raw.totalStock ?? 0),

    isDeleted: raw.isDeleted === true ? 1 : 0,

    cachedAt: Date.now(),

    ...(current?.legacyQuantity !== undefined
      ? { legacyQuantity: current.legacyQuantity }
      : {}),

    ...(current?.legacyExpiryDate
      ? { legacyExpiryDate: current.legacyExpiryDate }
      : {}),

    ...(current?.legacyManufactureDate
      ? { legacyManufactureDate: current.legacyManufactureDate }
      : {}),

    ...(current?.legacyPrice !== undefined
      ? { legacyPrice: current.legacyPrice }
      : {}),

    ...(current?.legacyBuyingPrice !== undefined
      ? { legacyBuyingPrice: current.legacyBuyingPrice }
      : {}),
  } as LocalProduct;
}

// --------------------------------------------------
// Download remote changes
// --------------------------------------------------

export async function pullRemoteChanges(): Promise<PullResult> {
  await openDexieDatabase();

  // Authentication and active account validation.
  await authenticatePull();

  let productsCursor: string | null = null;
  let batchesCursor: string | null = null;
  let transactionsCursor: string | null = null;

  let productsDone = false;
  let batchesDone = false;
  let transactionsDone = false;

  const totals: PullResult = {
    products: 0,
    batches: 0,
    transactions: 0,
  };

  let more = true;

  while (more) {
    // ----------------------------------------------
    // Fetch all three collections in parallel.
    // ----------------------------------------------

    const [products, batches, transactions] = await Promise.all([
      productsDone
        ? Promise.resolve({
            docs: [],
            nextCursor: null,
          })
        : readPage<Record<string, unknown>>(
            "products",
            "updatedAt",
            productsCursor,
          ),

      batchesDone
        ? Promise.resolve({
            docs: [],
            nextCursor: null,
          })
        : readPage<StockBatch>("stockBatches", "updatedAt", batchesCursor),

      transactionsDone
        ? Promise.resolve({
            docs: [],
            nextCursor: null,
          })
        : readPage<StockTransaction>(
            "stockTransactions",
            "createdAt",
            transactionsCursor,
          ),
    ]);

    const page: PullResponse = {
      products,
      batches,
      transactions,
    };

    // Read pending operations before applying cloud data.
    const queue = await dexieDb.syncQueue.toArray();

    // ----------------------------------------------
    // Apply cloud changes atomically to Dexie.
    // ----------------------------------------------

    await dexieDb.transaction(
      "rw",
      dexieDb.products,
      dexieDb.stockBatches,
      dexieDb.stockTransactions,
      async () => {
        // ------------------------------------------
        // Products
        // ------------------------------------------

        for (const raw of page.products.docs) {
          const id = String(raw.id ?? "");

          if (!id || hasPendingProductOperation(queue, id)) {
            continue;
          }

          const current = await dexieDb.products.get(id);

          const product = normalizeProduct(raw, current);

          // Preserve locally pending stock changes.
          if (
            current &&
            queue.some((item) => queueReferencesProduct(item, id))
          ) {
            product.totalStock = current.totalStock ?? product.totalStock;
          }

          // Never replace a newer local product revision.
          if (!current || (product.revision ?? 1) >= (current.revision ?? 1)) {
            await dexieDb.products.put(product);
            totals.products++;
          }
        }

        // ------------------------------------------
        // Stock batches
        // ------------------------------------------

        for (const batch of page.batches.docs) {
          if (
            queue.some((item) =>
              queueReferencesBatch(item, batch.id, batch.productId),
            )
          ) {
            continue;
          }

          const current = await dexieDb.stockBatches.get(batch.id);

          if (!current || batch.updatedAt >= current.updatedAt) {
            await dexieDb.stockBatches.put(batch);
            totals.batches++;
          }
        }

        // ------------------------------------------
        // Stock transactions (immutable ledger)
        // ------------------------------------------

        for (const stockTransaction of page.transactions.docs) {
          const current = await dexieDb.stockTransactions.get(
            stockTransaction.id,
          );

          if (!current) {
            await dexieDb.stockTransactions.add(stockTransaction);

            totals.transactions++;
          }
        }
      },
    );

    // ----------------------------------------------
    // Update pagination cursors.
    // ----------------------------------------------

    productsCursor = page.products.nextCursor;
    batchesCursor = page.batches.nextCursor;
    transactionsCursor = page.transactions.nextCursor;

    productsDone = !productsCursor;
    batchesDone = !batchesCursor;
    transactionsDone = !transactionsCursor;

    more = !(productsDone && batchesDone && transactionsDone);
  }

  // ----------------------------------------------
  // Save successful pull timestamp.
  // ----------------------------------------------

  const now = Date.now();

  await dexieDb.syncMetadata.put({
    key: "lastSuccessfulPullAt",
    value: now,
    updatedAt: now,
  });

  return totals;
}
