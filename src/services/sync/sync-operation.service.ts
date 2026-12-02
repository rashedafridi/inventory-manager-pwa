import {
  collection,
  doc,
  limit,
  query,
  runTransaction,
  where,
  type DocumentReference,
} from "firebase/firestore";

import { getDb, initializeFirebaseAuth } from "@/lib/firebase/client";

import type {
  StockBatch,
  StockTransaction,
  SyncQueueItem,
} from "@/typesAndConst/inventory";

import { allocateFefo } from "@/services/fefo.service";

// --------------------------------------------------
// Error handling
// --------------------------------------------------

export class SyncOperationError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
    public readonly conflictKind?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "SyncOperationError";
  }

  get isConflict() {
    return this.status === 409;
  }

  get isAuthenticationError() {
    return this.status === 401 || this.status === 403;
  }

  get isRetryable() {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

// --------------------------------------------------
// Helpers
// --------------------------------------------------

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(
  message: string,
  status = 400,
  code = "invalid-argument",
  conflictKind?: string,
  details?: Record<string, unknown>,
): never {
  console.log("{error :>> ", { message, code, status, conflictKind, details });
  throw new SyncOperationError(message, code, status, conflictKind, details);
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    fail(`${label} is required.`);
  }

  return value;
}

function timestampMillis(value: unknown): number {
  if (typeof value === "number") return value;

  if (
    value &&
    typeof value === "object" &&
    "toMillis" in value &&
    typeof value.toMillis === "function"
  ) {
    return value.toMillis();
  }

  if (isRecord(value) && "_seconds" in value) {
    return Number(value._seconds) * 1000;
  }

  if (isRecord(value) && "seconds" in value) {
    return Number(value.seconds) * 1000;
  }

  return 0;
}

function isValidISODate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00.000Z`);

  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function getBusinessISODate(): string {
  const timeZone = process.env.NEXT_PUBLIC_BUSINESS_TIME_ZONE || "UTC";

  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());

    const values = Object.fromEntries(
      parts.map((part) => [part.type, part.value]),
    );

    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    fail("Business time zone is invalid.", 500, "failed-precondition");
  }
}

function getBarcodeKey(barcode: unknown): string {
  if (typeof barcode !== "string") return "";

  const normalized = barcode.trim().replace(/\s+/g, "").toUpperCase();

  return normalized ? encodeURIComponent(normalized) : "";
}

// --------------------------------------------------
// Authentication
// --------------------------------------------------

async function getActor() {
  const auth = await initializeFirebaseAuth();
  const user = auth.currentUser;

  if (!user) {
    fail("Authentication is required.", 401, "unauthenticated");
  }

  let profileSnapshot;
  let tokenResult;

  try {
    [profileSnapshot, tokenResult] = await Promise.all([
      import("firebase/firestore").then(({ getDoc }) =>
        getDoc(doc(getDb(), "users", user.uid)),
      ),
      user.getIdTokenResult(),
    ]);
  } catch {
    fail("Unable to verify your account.", 401, "unauthenticated");
  }

  if (!profileSnapshot.exists() || profileSnapshot.data().isActive !== true) {
    fail(
      "This account is inactive or has no profile.",
      403,
      "permission-denied",
    );
  }

  const profile = profileSnapshot.data();

  return {
    uid: user.uid,
    role: profile.role as string,
    isAdmin: tokenResult.claims.admin === true && profile.role === "admin",
  };
}

// --------------------------------------------------
// Product synchronization
// --------------------------------------------------

async function syncProduct(
  operation: SyncQueueItem,
  uid: string,
  isAdmin: boolean,
) {
  const product = operation.payload.product;

  if (!isRecord(product)) {
    fail("Product payload is invalid.");
  }

  const productId = requireString(product.id, "Product ID");

  requireString(product.name, "Product name");
  requireString(product.sku, "Product SKU");
  requireString(product.unit, "Product unit");

  const lowStockThreshold = Number(product.lowStockThreshold ?? 0);

  if (!Number.isSafeInteger(lowStockThreshold) || lowStockThreshold < 0) {
    fail("Low-stock threshold must be a non-negative whole number.");
  }

  if (typeof product.barcode === "string" && product.barcode.length > 128) {
    fail("Barcode is too long.");
  }

  if (productId !== operation.entityId) {
    fail("Product ID does not match the queued entity.");
  }

  const productRef = doc(getDb(), "products", productId);
  const ledgerRef = doc(getDb(), "syncOperations", operation.id);

  const barcode =
    typeof product.barcode === "string" ? product.barcode.trim() : "";

  const barcodeKey = getBarcodeKey(barcode);

  const barcodeRef = barcodeKey
    ? doc(getDb(), "productBarcodes", barcodeKey)
    : null;

  return runTransaction(getDb(), async (transaction) => {
    const [ledger, remoteProduct] = await Promise.all([
      transaction.get(ledgerRef),
      transaction.get(productRef),
    ]);

    if (ledger.exists()) {
      console.log('"object" :>> ', productId , "object it exist", operation.id);
      return {
        confirmed: true as const,
        remoteId: productId,
        duplicate: true,
      };
    }

    if (operation.operation === "create" && product.createdBy !== uid) {
      fail(
        "You cannot create a product on behalf of another user.",
        403,
        "permission-denied",
      );
    }

    if (operation.operation !== "create" && !isAdmin) {
      fail(
        "Only administrators can edit or delete products.",
        403,
        "permission-denied",
      );
    }

    if (operation.operation === "create") {
      if (remoteProduct.exists()) {
        if (remoteProduct.data().createdBy === uid) {
          transaction.set(ledgerRef, {
            operationId: operation.id,
            uid,
            entityId: productId,
            createdAt: Date.now(),
          });

          return {
            confirmed: true as const,
            remoteId: productId,
            duplicate: true,
          };
        }

        fail(
          "A different cloud product already uses this ID.",
          409,
          "already-exists",
          "product_version",
        );
      }

      const barcodeSnapshot = barcodeRef
        ? await transaction.get(barcodeRef)
        : null;

      if (barcodeSnapshot?.exists()) {
        fail(
          "This barcode is already assigned to another product.",
          409,
          "already-exists",
          "product_version",
        );
      }

      const now = Date.now();

      transaction.set(productRef, {
        ...product,
        id: productId,
        totalStock: 0,
        revision: 1,
        nameLowercase: String(product.name).toLocaleLowerCase(),
        barcodeKey: barcodeKey || null,
        isDeleted: false,
        deletedAt: null,
        deletedBy: null,
        createdAt: timestampMillis(product.createdAt) || now,
        updatedAt: timestampMillis(product.updatedAt) || now,
      });

      if (barcodeRef) {
        transaction.set(barcodeRef, {
          barcode,
          productId,
          createdBy: uid,
          createdAt: now,
        });
      }
    } else {
      if (!remoteProduct.exists()) {
        fail(
          "The cloud product no longer exists.",
          409,
          "not-found",
          "product_version",
        );
      }

      const remote = remoteProduct.data();

      const baseRevision = Number(operation.payload.baseRevision ?? 0);
      const remoteRevision = Number(remote.revision ?? 1);
      const baseUpdatedAt = Number(operation.payload.baseUpdatedAt ?? 0);

      const versionMatches =
        baseRevision > 0
          ? remoteRevision === baseRevision
          : timestampMillis(remote.updatedAt) === baseUpdatedAt;

      if (!versionMatches) {
        fail(
          "The product was changed on another device. Review the cloud version before retrying.",
          409,
          "product-version-conflict",
          "product_version",
          {
            remoteProduct: {
              ...remote,
              revision: remoteRevision,
              updatedAt: timestampMillis(remote.updatedAt),
            },
          },
        );
      }

      const oldBarcode =
        typeof remote.barcode === "string" ? remote.barcode.trim() : "";

      const oldKey = getBarcodeKey(oldBarcode);
      const newKey = barcodeKey;

      // Read the new barcode before performing any writes.
      if (newKey && newKey !== oldKey && barcodeRef) {
        const barcodeSnapshot = await transaction.get(barcodeRef);

        if (
          barcodeSnapshot.exists() &&
          barcodeSnapshot.data().productId !== productId
        ) {
          fail(
            "This barcode is already assigned to another product.",
            409,
            "already-exists",
            "product_version",
          );
        }
      }

      if (oldKey && oldKey !== newKey) {
        transaction.delete(doc(getDb(), "productBarcodes", oldKey));
      }

      if (operation.operation === "delete") {
        const now = Date.now();

        transaction.update(productRef, {
          isDeleted: true,
          deletedAt: now,
          deletedBy: uid,
          updatedBy: uid,
          updatedAt: now,
          revision: remoteRevision + 1,
        });

        if (oldKey) {
          transaction.delete(doc(getDb(), "productBarcodes", oldKey));
        }
      } else {
        const allowed = [
          "name",
          "description",
          "sku",
          "barcode",
          "barcodeKey",
          "qrCode",
          "category",
          "brand",
          "unit",
          "imageUrl",
          "imagePath",
          "lowStockThreshold",
        ];

        const update: Record<string, unknown> = {
          updatedBy: uid,
          updatedAt: timestampMillis(product.updatedAt) || Date.now(),
          revision: remoteRevision + 1,
        };

        for (const key of allowed) {
          if (key in product) {
            update[key] = key === "barcodeKey" ? newKey || null : product[key];
          }
        }

        if ("name" in update) {
          update.nameLowercase = String(update.name).toLocaleLowerCase();
        }

        transaction.update(productRef, update);

        if (newKey && newKey !== oldKey && barcodeRef) {
          transaction.set(barcodeRef, {
            barcode,
            productId,
            createdBy: uid,
            createdAt: Date.now(),
          });
        }
      }
    }

    transaction.set(ledgerRef, {
      operationId: operation.id,
      uid,
      entityId: productId,
      createdAt: Date.now(),
    });
    console.log("upload confarm");
    return {
      confirmed: true as const,
      remoteId: productId,
      duplicate: false,
    };
  });
}

// --------------------------------------------------
// Stock movement parsing
// --------------------------------------------------

interface StockMovement {
  batchId: string;
  delta: number;
  batch?: StockBatch;
  transaction: StockTransaction;
}

function parseStockMovements(operation: SyncQueueItem): StockMovement[] {
  const payload = operation.payload;
  const type = payload.operationType;

  if (type === "stock_in") {
    if (!isRecord(payload.batch) || !isRecord(payload.transaction)) {
      fail("Stock-in payload is invalid.");
    }

    const batch = payload.batch as unknown as StockBatch;

    requireString(batch.batchNumber, "Batch number");

    if (batch.expiryDate != null && !isValidISODate(batch.expiryDate)) {
      fail("Batch expiry date must be a valid YYYY-MM-DD date.");
    }

    if (
      typeof batch.expiryDate === "string" &&
      batch.expiryDate < getBusinessISODate()
    ) {
      fail("Expired stock cannot be received as a new batch.");
    }

    if (
      batch.manufacturingDate != null &&
      !isValidISODate(batch.manufacturingDate)
    ) {
      fail("Batch manufacturing date must be a valid YYYY-MM-DD date.");
    }

    const stockTransaction = payload.transaction as unknown as StockTransaction;

    return [
      {
        batchId: requireString(stockTransaction.batchId, "Batch ID"),
        delta: Number(stockTransaction.quantityChange),
        batch,
        transaction: stockTransaction,
      },
    ];
  }

  if (type === "stock_out") {
    if (!Array.isArray(payload.allocations)) {
      fail("Stock-out allocations are invalid.");
    }

    return payload.allocations.map((entry) => {
      if (!isRecord(entry) || !isRecord(entry.transaction)) {
        fail("Stock-out allocation is invalid.");
      }

      const stockTransaction = entry.transaction as unknown as StockTransaction;

      return {
        batchId: requireString(stockTransaction.batchId, "Batch ID"),
        delta: Number(stockTransaction.quantityChange),
        transaction: stockTransaction,
      };
    });
  }

  if (type === "adjustment") {
    if (!isRecord(payload.updatedBatch) || !isRecord(payload.transaction)) {
      fail("Adjustment payload is invalid.");
    }

    const stockTransaction = payload.transaction as unknown as StockTransaction;

    return [
      {
        batchId: requireString(stockTransaction.batchId, "Batch ID"),
        delta: Number(stockTransaction.quantityChange),
        batch: payload.updatedBatch as unknown as StockBatch,
        transaction: stockTransaction,
      },
    ];
  }

  fail("Unsupported stock operation.");
}

// --------------------------------------------------
// Stock synchronization
// --------------------------------------------------

async function syncStock(operation: SyncQueueItem, uid: string) {
  const movements = parseStockMovements(operation);
  console.log('syncStock operation :>> ', operation);
  if (movements.length > 200) {
    fail("A single stock operation cannot span more than 200 batches.");
  }

  for (const movement of movements) {
    requireString(movement.transaction.id, "Stock transaction ID");
  }

  if (
    !movements.length ||
    movements.some(
      (movement) =>
        !Number.isSafeInteger(movement.delta) || movement.delta === 0,
    )
  ) {
    fail("Stock movement quantity is invalid.");
  }

  const operationType = operation.payload.operationType;

  const expectedTransactionType =
    operationType === "stock_in"
      ? "stock_in"
      : operationType === "stock_out"
        ? "stock_out"
        : "adjustment";

  if (
    movements.some(
      ({ transaction, delta, batchId }) =>
        transaction.performedBy !== uid ||
        transaction.type !== expectedTransactionType ||
        transaction.batchId !== batchId ||
        transaction.quantity !== Math.abs(delta) ||
        (expectedTransactionType === "stock_in" && delta <= 0) ||
        (expectedTransactionType === "stock_out" && delta >= 0),
    )
  ) {
    fail("Stock transaction fields do not match the requested operation.");
  }

  const productId = requireString(
    movements[0].transaction.productId,
    "Product ID",
  );

  if (
    movements.some(
      ({ transaction, batch }) =>
        transaction.productId !== productId ||
        (batch &&
          (batch.productId !== productId || batch.id !== transaction.batchId)),
    )
  ) {
    fail(
      "A stock operation cannot span products or mismatched batch identities.",
    );
  }

  if (
    new Set(movements.map((movement) => movement.batchId)).size !==
      movements.length ||
    new Set(movements.map((movement) => movement.transaction.id)).size !==
      movements.length
  ) {
    fail(
      "A stock operation cannot contain duplicate batch or transaction IDs.",
    );
  }

  const productRef = doc(getDb(), "products", productId);
  const ledgerRef = doc(getDb(), "stockOperations", operation.id);

  const batchRefs = movements.map((movement) =>
    doc(getDb(), "stockBatches", movement.batchId),
  );

  const transactionRefs = movements.map((movement) =>
    doc(getDb(), "stockTransactions", movement.transaction.id),
  );

  return runTransaction(getDb(), async (transaction) => {
    // All reads must happen before writes.
    const [ledger, productSnapshot, ...batchSnapshots] = await Promise.all([
      transaction.get(ledgerRef),
      transaction.get(productRef),
      ...batchRefs.map((ref) => transaction.get(ref)),
    ]);

    if (ledger.exists()) {
      console.log("stock exist");
      return {
        confirmed: true as const,
        remoteId: operation.id,
        duplicate: true,
      };
    }

    if (
      !productSnapshot.exists() ||
      productSnapshot.data().isDeleted === true
    ) {
      fail(
        "The product is unavailable in the cloud.",
        409,
        "failed-precondition",
        "stock_rejected",
      );
    }

    const allProductBatches =
      operationType === "stock_out"
        ? await transaction.get(
            query(
              collection(getDb(), "stockBatches"),
              where("productId", "==", productId),
              limit(500),
            ),
          )
        : null;

    const existingTransactions = await Promise.all(
      transactionRefs.map((ref) => transaction.get(ref)),
    );

    const existingCount = existingTransactions.filter((snapshot) =>
      snapshot.exists(),
    ).length;

    if (existingCount > 0) {
      const allMatch =
        existingCount === movements.length &&
        movements.every((movement, index) => {
          const remoteTransaction = existingTransactions[index].data();

          return (
            remoteTransaction?.productId === movement.transaction.productId &&
            remoteTransaction?.batchId === movement.transaction.batchId &&
            remoteTransaction?.type === movement.transaction.type &&
            remoteTransaction?.quantityChange ===
              movement.transaction.quantityChange &&
            remoteTransaction?.performedBy === movement.transaction.performedBy
          );
        });

      if (allMatch) {
        transaction.set(ledgerRef, {
          operationId: operation.id,
          uid,
          productId,
          createdAt: Date.now(),
          recoveredFromExistingTransactions: true,
        });

        return {
          confirmed: true as const,
          remoteId: operation.id,
          duplicate: true,
        };
      }

      fail(
        "Existing transaction IDs do not match this operation. Manual review is required.",
        409,
        "partial-operation",
        "stock_rejected",
      );
    }

    // ----------------------------------------------
    // FEFO validation
    // ----------------------------------------------

    if (allProductBatches) {
      if (allProductBatches.size >= 500) {
        fail(
          "This product has too many stock batches for a safe atomic FEFO check.",
          409,
          "failed-precondition",
          "stock_rejected",
        );
      }

      const today = getBusinessISODate();

      const cloudBatches = allProductBatches.docs.map((snapshot) => {
        const data = snapshot.data();

        return {
          ...data,
          id: snapshot.id,
          productId,
          quantity: Number(data.quantity ?? 0),
          createdAt: timestampMillis(data.createdAt),
          updatedAt: timestampMillis(data.updatedAt),
        } as unknown as StockBatch;
      });

      const requestedByBatch = new Map<string, number>();

      const requestedTotal = movements.reduce(
        (total, movement) => total + Math.abs(movement.delta),
        0,
      );

      for (const movement of movements) {
        requestedByBatch.set(
          movement.batchId,
          (requestedByBatch.get(movement.batchId) ?? 0) +
            Math.abs(movement.delta),
        );
      }

      let expectedAllocations: Array<{
        batch: StockBatch;
        quantity: number;
      }> = [];

      try {
        expectedAllocations = allocateFefo(cloudBatches, requestedTotal, today);
      } catch {
        expectedAllocations = [];
      }

      const expectedByBatch = new Map(
        expectedAllocations.map(({ batch, quantity }) => [batch.id, quantity]),
      );

      const matchesFefo =
        expectedByBatch.size === requestedByBatch.size &&
        [...expectedByBatch].every(
          ([batchId, quantity]) => requestedByBatch.get(batchId) === quantity,
        );

      if (!matchesFefo) {
        fail(
          "Cloud stock changed while this device was offline. Review the refreshed batches before retrying.",
          409,
          "fefo-conflict",
          "stock_rejected",
          {
            remoteBatches: allProductBatches.docs.map((snapshot) => ({
              ...snapshot.data(),
              id: snapshot.id,
            })),
            businessDate: today,
          },
        );
      }
    }

    // ----------------------------------------------
    // Validate stock quantities
    // ----------------------------------------------

    let totalDelta = 0;

    const rejectedBatches: Array<Record<string, unknown>> = [];

    const batchWrites: Array<{
      ref: DocumentReference;
      data: Record<string, unknown>;
      exists: boolean;
    }> = [];

    movements.forEach((movement, index) => {
      const snapshot = batchSnapshots[index];
      const current = snapshot.exists() ? snapshot.data() : undefined;

      if (!current && movement.delta < 0) {
        rejectedBatches.push({
          id: movement.batchId,
          quantity: 0,
          updatedAt: Date.now(),
        });

        return;
      }

      const currentQuantity = Number(current?.quantity ?? 0);
      const nextQuantity = currentQuantity + movement.delta;

      if (!Number.isSafeInteger(nextQuantity) || nextQuantity < 0) {
        rejectedBatches.push({
          id: movement.batchId,
          quantity: currentQuantity,
          updatedAt: timestampMillis(current?.updatedAt) || Date.now(),
        });

        return;
      }

      if (!current && operationType === "adjustment") {
        fail(
          "The batch being adjusted no longer exists.",
          409,
          "failed-precondition",
          "stock_rejected",
        );
      }

      const metadata = current ?? movement.batch;

      if (!metadata) {
        fail("Stock batch metadata is missing.");
      }

      batchWrites.push({
        ref: batchRefs[index],
        exists: snapshot.exists(),
        data: {
          ...metadata,
          id: movement.batchId,
          productId,
          quantity: nextQuantity,
          updatedAt: Date.now(),
          updatedBy: uid,
        },
      });

      totalDelta += movement.delta;
    });

    if (rejectedBatches.length) {
      fail(
        "Insufficient cloud stock for this operation.",
        409,
        "insufficient-stock",
        "stock_rejected",
        {
          remoteBatches: batchSnapshots.map((snapshot, index) => ({
            id: movements[index].batchId,
            quantity: Number(snapshot.data()?.quantity ?? 0),
            updatedAt:
              timestampMillis(snapshot.data()?.updatedAt) || Date.now(),
          })),
        },
      );
    }

    // ----------------------------------------------
    // Validate product total
    // ----------------------------------------------

    const productData = productSnapshot.data();

    const currentTotal = Number(productData.totalStock ?? 0);
    const nextTotal = currentTotal + totalDelta;

    if (!Number.isSafeInteger(nextTotal) || nextTotal < 0) {
      fail(
        "The resulting product stock would be invalid.",
        409,
        "insufficient-stock",
        "stock_rejected",
      );
    }

    // ----------------------------------------------
    // Commit writes
    // ----------------------------------------------

    batchWrites.forEach(({ ref, data, exists }) => {
      const cleanData = Object.fromEntries(Object.entries(data).filter(([_, value]) => value != null && value != undefined ));
      console.log('cleanData :>> ', cleanData);
  //     for (const key in obj) {
  //   if (obj[key] == null) {
  //     delete obj[key];
  //   }
  // }

      transaction.set(ref, cleanData);
    });

    movements.forEach((movement, index) => {
      transaction.set(transactionRefs[index], {
        ...movement.transaction,
        id: movement.transaction.id,
        createdAt:
          timestampMillis(movement.transaction.createdAt) || Date.now(),
      });
    });

    transaction.update(productRef, {
      totalStock: nextTotal,
      stockUpdatedAt: Date.now(),
    });

    transaction.set(ledgerRef, {
      operationId: operation.id,
      uid,
      productId,
      transactionIds: movements.map(({ transaction: item }) => item.id),
      createdAt: Date.now(),
    });

    return {
      confirmed: true as const,
      remoteId: operation.id,
      duplicate: false,
    };
  });
}

// --------------------------------------------------
// Public synchronization function
// --------------------------------------------------

export async function syncOperation(operation: SyncQueueItem) {
  console.log("operation recived :>> ", operation);
  if (
    !operation ||
    typeof operation.id !== "string" ||
    !operation.id.trim() ||
    operation.id.length > 200
  ) {
    fail("Queue operation ID is invalid.");
  }

  if (!isRecord(operation.payload)) {
    fail("Queue operation payload is invalid.");
  }

  const actor = await getActor();

  if (operation.userId !== actor.uid) {
    fail("Queue ownership is invalid.", 403, "permission-denied");
  }

  if (operation.entityType === "product") {
    if (!["create", "update", "delete"].includes(operation.operation)) {
      fail("Unsupported product operation.");
    }
    console.log('"product" :>> ', "product");
    return syncProduct(operation, actor.uid, actor.isAdmin);
  }

  if (operation.entityType === "stock_transaction") {
    if (operation.operation !== "create") {
      fail("Stock movement queue operations must be creates.");
    }

    return syncStock(operation, actor.uid);
  }

  fail(`Unsupported synchronization entity: ${operation.entityType}`);
}

// Your existing queue processor can now call syncOperation() directly.

// import { syncOperation } from "@/services/sync/sync-operation.service";

// async function processQueuedOperation(operation: SyncQueueItem) {
//   try {
//     const result = await syncOperation(operation);

//     // Only remove the operation after confirmed success.
//     await getDb().transaction(
//       "rw",
//       getDb().syncQueue,
//       async () => {
//         await getDb().syncQueue.delete(operation.id);
//       }
//     );

//     return result;
//   } catch (error) {
//     if (error instanceof SyncOperationError) {
//       if (error.isConflict) {
//         // Preserve the operation for conflict resolution.
//         console.warn("Sync conflict:", error.code, error.details);
//       } else if (error.isAuthenticationError) {
//         // Pause synchronization until authentication is restored.
//       } else if (error.isRetryable) {
//         // Keep queued and retry later.
//       } else {
//         // Keep the operation and mark it as requiring attention.
//       }
//     }

//     throw error;
//   }
// }

// security roles

// rules_version = '2';

// service cloud.firestore {
//   match /databases/{database}/documents {

//     function signedIn() {
//       return request.auth != null;
//     }

//     function activeUser() {
//       return signedIn()
//         && exists(
//           /databases/$(database)/documents/users/$(request.auth.uid)
//         )
//         && get(
//           /databases/$(database)/documents/users/$(request.auth.uid)
//         ).data.isActive == true;
//     }

//     function adminUser() {
//       return activeUser()
//         && get(
//           /databases/$(database)/documents/users/$(request.auth.uid)
//         ).data.role == 'admin'
//         && request.auth.token.admin == true;
//     }

//     // User profiles
//     match /users/{userId} {
//       allow read: if signedIn()
//         && request.auth.uid == userId;

//       allow write: if false;
//     }

//     // Products
//     match /products/{productId} {

//       allow read: if activeUser();

//       allow create: if activeUser()
//         && request.resource.data.id == productId
//         && request.resource.data.createdBy == request.auth.uid
//         && request.resource.data.revision == 1
//         && request.resource.data.totalStock == 0
//         && request.resource.data.isDeleted == false;

//       allow update: if adminUser()
//         || (
//           activeUser()
//           && request.resource.data
//             .diff(resource.data)
//             .affectedKeys()
//             .hasOnly([
//               'totalStock',
//               'stockUpdatedAt'
//             ])
//           && request.resource.data.totalStock is int
//           && request.resource.data.totalStock >= 0
//         );

//       allow delete: if false;
//     }

//     // Stock batches
//     match /stockBatches/{batchId} {
//       allow read: if activeUser();

//       allow create, update: if activeUser()
//         && request.resource.data.id == batchId
//         && request.resource.data.updatedBy == request.auth.uid
//         && request.resource.data.quantity is int
//         && request.resource.data.quantity >= 0;

//       allow delete: if false;
//     }

//     // Stock transactions
//     match /stockTransactions/{transactionId} {
//       allow read: if activeUser();

//       allow create: if activeUser()
//         && request.resource.data.id == transactionId
//         && request.resource.data.performedBy == request.auth.uid
//         && request.resource.data.quantity is int
//         && request.resource.data.quantity > 0;

//       allow update, delete: if false;
//     }

//     // Barcode registry
//     match /productBarcodes/{barcodeId} {
//       allow read: if activeUser();

//       allow create: if activeUser()
//         && request.resource.data.productId is string
//         && request.resource.data.createdBy == request.auth.uid;

//       allow update: if activeUser()
//         && request.resource.data.productId is string;

//       allow delete: if activeUser();
//     }

//     // Product operation idempotency
//     match /syncOperations/{operationId} {
//       allow read: if activeUser();

//       allow create: if activeUser()
//         && request.resource.data.uid == request.auth.uid
//         && request.resource.data.operationId == operationId;

//       allow update, delete: if false;
//     }

//     // Stock operation idempotency
//     match /stockOperations/{operationId} {
//       allow read: if activeUser();

//       allow create: if activeUser()
//         && request.resource.data.uid == request.auth.uid
//         && request.resource.data.operationId == operationId;

//       allow update, delete: if false;
//     }
//   }
// }
