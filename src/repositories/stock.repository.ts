import type {
  ISODate,
  StockBatch,
  StockTransaction,
  StockTransactionType,
  SyncQueueItem,
} from "@/typesAndConst/inventory";
import { allocateFefo } from "@/services/fefo.service";
import {
  getLocalISODate,
  isValidISODate,
} from "@/services/stock-validation";
import { dexieDb, openDexieDatabase } from "@/lib/dexie/db";
import { notifySyncQueueChanged } from "@/lib/sync/events";

export interface AddStockInput {
  productId: string;
  batchNumber: string;
  quantity: number;
  expiryDate?: ISODate | null;
  manufacturingDate?: ISODate | null;
  purchasePrice?: number;
  sellingPrice?: number;
  supplierId?: string | null;
  userId: string;
  operationId?: string;
}

export interface RemoveStockInput {
  productId: string;
  quantity: number;
  userId: string;
  /** Omit to allocate across batches using FEFO. */
  batchId?: string;
  reason?: string;
  operationId?: string;
}

export interface AdjustStockInput {
  productId: string;
  batchId: string;
  /** Physical count after correction; zero is allowed. */
  newQuantity: number;
  reason: string;
  userId: string;
  operationId?: string;
}

export interface StockHistoryOptions {
  limit?: number;
  offset?: number;
  sortDirection?: "asc" | "desc";
}

export interface StockOperationResult {
  transactionIds: string[];
  batchIds: string[];
  duplicate: boolean;
}

export class StockRepositoryError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "StockRepositoryError";
    this.cause = cause;
  }
}

function createId(): string {
  if (!globalThis.crypto?.randomUUID) {
    throw new StockRepositoryError(
      "A secure random ID generator is unavailable in this browser.",
    );
  }
  return globalThis.crypto.randomUUID();
}

function requireText(value: string, label: string): void {
  if (typeof value !== "string" || !value.trim())
    throw new StockRepositoryError(`${label} is required.`);
}

function requirePositiveQuantity(quantity: number): void {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new StockRepositoryError(
      "Quantity must be a whole number greater than zero.",
    );
  }
}

function requireNonNegativeQuantity(quantity: number): void {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new StockRepositoryError(
      "New quantity must be a whole number zero or greater.",
    );
  }
}

function validateDate(value: string | null | undefined, label: string): void {
  if (value != null && !isValidISODate(value)) {
    throw new StockRepositoryError(`${label} must be a valid YYYY-MM-DD date.`);
  }
}

function queueRecord(
  operationId: string,
  userId: string,
  payload: Record<string, unknown>,
  now: number,
): SyncQueueItem {
  return {
    id: `stock-operation:${operationId}`,
    userId,
    entityType: "stock_transaction",
    entityId: operationId,
    operation: "create",
    payload,
    status: "pending",
    retryCount: 0,
    maxRetries: 8,
    createdAt: now,
    updatedAt: now,
    nextRetryAt: null,
    lastError: null,
    completedAt: null,
  };
}

function assertSameOperation(
  transactions: StockTransaction[],
  expected: { productId: string; type: StockTransactionType; quantity: number },
): void {
  if (
    transactions.some(
      (item) =>
        item.productId !== expected.productId || item.type !== expected.type,
    ) ||
    transactions.reduce(
      (total, item) => total + Math.abs(item.quantityChange),
      0,
    ) !== expected.quantity
  ) {
    throw new StockRepositoryError(
      "This operation ID has already been used for a different stock operation.",
    );
  }
}

async function assertActiveProduct(productId: string): Promise<void> {
  const product = await dexieDb.products.get(productId);
  if (!product || product.isDeleted)
    throw new StockRepositoryError(
      "Active product was not found in the local database.",
    );
}

/** Recomputes the denormalized product total from the canonical local batches. */
async function refreshLocalProductTotal(productId: string): Promise<void> {
  const product = await dexieDb.products.get(productId);
  if (!product)
    throw new StockRepositoryError(
      "Product disappeared while updating local stock totals.",
    );
  const batches = await dexieDb.stockBatches
    .where("productId")
    .equals(productId)
    .toArray();
  const totalStock = batches.reduce(
    (total, batch) => total + batch.quantity,
    0,
  );
  await dexieDb.products.update(productId, { totalStock });
}

function sortBatchesFefo(
  batches: StockBatch[],
  today = getLocalISODate(),
): StockBatch[] {
  return batches
    .filter(
      (batch) =>
        batch.quantity > 0 && (!batch.expiryDate || batch.expiryDate >= today),
    )
    .sort((a, b) => {
      if (!a.expiryDate && !b.expiryDate) return a.createdAt - b.createdAt;
      if (!a.expiryDate) return 1;
      if (!b.expiryDate) return -1;
      return (
        a.expiryDate.localeCompare(b.expiryDate) || a.createdAt - b.createdAt
      );
    });
}

/** Adds stock to a batch identified by product, batch number, and expiry date. */
export async function addStock(
  input: AddStockInput,
): Promise<StockOperationResult> {
  requireText(input.productId, "Product ID");
  // requireText(input.batchNumber, "Batch number");
  requireText(input.userId, "User ID");
  requirePositiveQuantity(input.quantity);
  validateDate(input.expiryDate, "Expiry date");
  validateDate(input.manufacturingDate, "Manufacturing date");
  // input.batchNumber = 
  const operationId = input.operationId?.trim() || createId();
  requireText(operationId, "Operation ID");
  const transactionId = operationId;
  const now = Date.now();

  try {
    await openDexieDatabase();
    return await dexieDb.transaction(
      "rw",
      dexieDb.products,
      dexieDb.stockBatches,
      dexieDb.stockTransactions,
      dexieDb.syncQueue,
      async () => {
        await assertActiveProduct(input.productId);
        const previous = await dexieDb.stockTransactions.get(transactionId);
        if (previous) {
          assertSameOperation([previous], {
            productId: input.productId,
            type: "stock_in",
            quantity: input.quantity,
          });
          const previousBatch = await dexieDb.stockBatches.get(
            previous.batchId,
          );
          if (
            !previousBatch ||
            previousBatch.batchNumber !== input.batchNumber.trim() ||
            (previousBatch.expiryDate ?? null) !== (input.expiryDate ?? null)
          )
            throw new StockRepositoryError(
              "The operation ID was reused with different batch details.",
            );
          return {
            transactionIds: [transactionId],
            batchIds: [previous.batchId],
            duplicate: true,
          };
        }
        const newbatchID = `batch_${createId()}`;
        const batchNumber = input.batchNumber.trim() || `BAC-${newbatchID.slice(6, 6+8).toUpperCase()}`;
        const existingBatches = await dexieDb.stockBatches
          .where("productId")
          .equals(input.productId)
          .toArray();
        const batch = existingBatches.find(
          (candidate) =>
            candidate.batchNumber === batchNumber &&
            (candidate.expiryDate ?? null) === (input.expiryDate ?? null),
        );
        const batchId = batch?.id ?? newbatchID;
        const updatedBatch: StockBatch = batch
          ? {
              ...batch,
              quantity: batch.quantity + input.quantity,
              updatedAt: now,
              updatedBy: input.userId,
              manufacturingDate:
                input.manufacturingDate ?? batch.manufacturingDate,
              purchasePrice: input.purchasePrice ?? batch.purchasePrice,
              sellingPrice: input.sellingPrice ?? batch.sellingPrice,
              supplierId: input.supplierId ?? batch.supplierId,
            }
          : {
              id: batchId,
              productId: input.productId,
              batchNumber ,
              quantity: input.quantity,
              expiryDate: input.expiryDate ?? null,
              manufacturingDate: input.manufacturingDate ?? null,
              purchasePrice: input.purchasePrice,
              sellingPrice: input.sellingPrice,
              supplierId: input.supplierId ?? null,
              createdAt: now,
              updatedAt: now,
              createdBy: input.userId,
              updatedBy: input.userId,
            };
        const transaction: StockTransaction = {
          id: transactionId,
          productId: input.productId,
          batchId,
          type: "stock_in",
          quantity: input.quantity,
          quantityChange: input.quantity,
          reason: "Stock received",
          performedBy: input.userId,
          createdAt: now,
        };

        if (batch) await dexieDb.stockBatches.put(updatedBatch);
        else await dexieDb.stockBatches.add(updatedBatch);
        await dexieDb.stockTransactions.add(transaction);
        await refreshLocalProductTotal(input.productId);
        await dexieDb.syncQueue.add(
          queueRecord(
            operationId,
            input.userId,
            {
              operationType: "stock_in",
              batchAction: batch ? "update" : "create",
              batch: updatedBatch,
              transaction,
            },
            now,
          ),
        );
        notifySyncQueueChanged();
        return {
          transactionIds: [transactionId],
          batchIds: [batchId],
          duplicate: false,
        };
      },
    );
  } catch (error) {
    if (error instanceof StockRepositoryError) throw error;
    throw new StockRepositoryError(
      "Unable to add stock. The local batch, transaction, and sync queue were rolled back.",
      error,
    );
  }
}

/** Removes stock from a specified batch, or uses FEFO when batchId is omitted. */
export async function removeStock(
  input: RemoveStockInput,
): Promise<StockOperationResult> {
  requireText(input.productId, "Product ID");
  requireText(input.userId, "User ID");
  if (input.batchId !== undefined) requireText(input.batchId, "Batch ID");
  requirePositiveQuantity(input.quantity);
  const operationId = input.operationId?.trim() || createId();
  requireText(operationId, "Operation ID");
  const now = Date.now();
  const reason = input.reason?.trim() || "Stock issued";

  try {
    await openDexieDatabase();
    return await dexieDb.transaction(
      "rw",
      dexieDb.products,
      dexieDb.stockBatches,
      dexieDb.stockTransactions,
      dexieDb.syncQueue,
      async () => {
        await assertActiveProduct(input.productId);
        const prior = await dexieDb.stockTransactions
          .where("productId")
          .equals(input.productId)
          .toArray();
        const duplicateTransactions = prior.filter(
          (item) =>
            item.id === operationId || item.id.startsWith(`${operationId}:`),
        );
        if (duplicateTransactions.length) {
          assertSameOperation(duplicateTransactions, {
            productId: input.productId,
            type: "stock_out",
            quantity: input.quantity,
          });
          if (
            input.batchId &&
            duplicateTransactions.some((item) => item.batchId !== input.batchId)
          ) {
            throw new StockRepositoryError(
              "This operation ID has already been used for a different stock batch.",
            );
          }
          return {
            transactionIds: duplicateTransactions.map((item) => item.id),
            batchIds: [
              ...new Set(duplicateTransactions.map((item) => item.batchId)),
            ],
            duplicate: true,
          };
        }

        let allocations: Array<{ batch: StockBatch; quantity: number }>;
        if (input.batchId) {
          const batch = await dexieDb.stockBatches.get(input.batchId);
          if (!batch || batch.productId !== input.productId)
            throw new StockRepositoryError(
              "Stock batch was not found for this product.",
            );
          if (batch.expiryDate && batch.expiryDate < getLocalISODate())
            throw new StockRepositoryError("Expired stock cannot be issued.");
          if (batch.quantity < input.quantity)
            throw new StockRepositoryError(
              `Insufficient stock in batch. Available: ${batch.quantity}.`,
            );
          allocations = [{ batch, quantity: input.quantity }];
        } else {
          const batches = await dexieDb.stockBatches
            .where("productId")
            .equals(input.productId)
            .toArray();
          allocations = allocateFefo(batches, input.quantity).map(
            ({ batch, quantity }) => ({ batch, quantity }),
          );
        }

        const transactions: StockTransaction[] = [];
        const updatedBatches: StockBatch[] = [];
        for (const allocation of allocations) {
          const updatedBatch: StockBatch = {
            ...allocation.batch,
            quantity: allocation.batch.quantity - allocation.quantity,
            updatedAt: now,
            updatedBy: input.userId,
          };
          const transaction: StockTransaction = {
            id: input.batchId
              ? operationId
              : `${operationId}:${allocation.batch.id}`,
            productId: input.productId,
            batchId: allocation.batch.id,
            type: "stock_out",
            quantity: allocation.quantity,
            quantityChange: -allocation.quantity,
            reason,
            performedBy: input.userId,
            createdAt: now,
          };
          if (updatedBatch.quantity < 0)
            throw new StockRepositoryError(
              "Stock quantity cannot become negative.",
            );
          updatedBatches.push(updatedBatch);
          transactions.push(transaction);
        }

        await dexieDb.stockBatches.bulkPut(updatedBatches);
        await dexieDb.stockTransactions.bulkAdd(transactions);
        await refreshLocalProductTotal(input.productId);
        await dexieDb.syncQueue.add(
          queueRecord(
            operationId,
            input.userId,
            {
              operationType: "stock_out",
              allocations: allocations.map((allocation, index) => ({
                batchId: allocation.batch.id,
                quantity: allocation.quantity,
                updatedBatch: updatedBatches[index],
                transaction: transactions[index],
              })),
            },
            now,
          ),
        );
        notifySyncQueueChanged();
        return {
          transactionIds: transactions.map((item) => item.id),
          batchIds: updatedBatches.map((item) => item.id),
          duplicate: false,
        };
      },
    );
  } catch (error) {
    if (error instanceof StockRepositoryError) throw error;
    throw new StockRepositoryError(
      "Unable to remove stock. Batch, transaction, and sync queue changes were rolled back.",
      error,
    );
  }
}

/** Sets a physical count and records the signed difference as an immutable adjustment. */
export async function adjustStock(
  input: AdjustStockInput,
): Promise<StockOperationResult & { quantityChange: number }> {
  requireText(input.productId, "Product ID");
  requireText(input.batchId, "Batch ID");
  requireText(input.reason, "Adjustment reason");
  requireText(input.userId, "User ID");
  requireNonNegativeQuantity(input.newQuantity);
  const operationId = input.operationId?.trim() || createId();
  requireText(operationId, "Operation ID");
  const now = Date.now();

  try {
    await openDexieDatabase();
    return await dexieDb.transaction(
      "rw",
      dexieDb.products,
      dexieDb.stockBatches,
      dexieDb.stockTransactions,
      dexieDb.syncQueue,
      async () => {
        await assertActiveProduct(input.productId);
        const previous = await dexieDb.stockTransactions.get(operationId);
        if (previous) {
          if (
            previous.productId !== input.productId ||
            previous.batchId !== input.batchId ||
            previous.type !== "adjustment"
          ) {
            throw new StockRepositoryError(
              "This operation ID has already been used for a different stock operation.",
            );
          }
          return {
            transactionIds: [operationId],
            batchIds: [input.batchId],
            quantityChange: previous.quantityChange,
            duplicate: true,
          };
        }

        const batch = await dexieDb.stockBatches.get(input.batchId);
        if (!batch || batch.productId !== input.productId)
          throw new StockRepositoryError(
            "Stock batch was not found for this product.",
          );
        const quantityChange = input.newQuantity - batch.quantity;
        if (quantityChange === 0)
          throw new StockRepositoryError(
            "The counted quantity is unchanged; no adjustment is needed.",
          );
        const updatedBatch: StockBatch = {
          ...batch,
          quantity: input.newQuantity,
          updatedAt: now,
          updatedBy: input.userId,
        };
        const transaction: StockTransaction = {
          id: operationId,
          productId: input.productId,
          batchId: input.batchId,
          type: "adjustment",
          quantity: Math.abs(quantityChange),
          quantityChange,
          reason: input.reason.trim(),
          performedBy: input.userId,
          createdAt: now,
        };
        await dexieDb.stockBatches.put(updatedBatch);
        await dexieDb.stockTransactions.add(transaction);
        await refreshLocalProductTotal(input.productId);
        await dexieDb.syncQueue.add(
          queueRecord(
            operationId,
            input.userId,
            {
              operationType: "adjustment",
              updatedBatch,
              transaction,
            },
            now,
          ),
        );
        notifySyncQueueChanged();
        return {
          transactionIds: [operationId],
          batchIds: [input.batchId],
          quantityChange,
          duplicate: false,
        };
      },
    );
  } catch (error) {
    if (error instanceof StockRepositoryError) throw error;
    throw new StockRepositoryError(
      "Unable to adjust stock. The batch, transaction, and sync queue were rolled back.",
      error,
    );
  }
}

/** Returns every batch for a product, including depleted and expired batches. */
export async function getStockByProduct(
  productId: string,
): Promise<StockBatch[]> {
  requireText(productId, "Product ID");
  try {
    await openDexieDatabase();
    return await dexieDb.stockBatches
      .where("productId")
      .equals(productId)
      .toArray();
  } catch (error) {
    throw new StockRepositoryError(
      "Unable to retrieve product stock batches.",
      error,
    );
  }
}

/** Totals non-depleted, non-expired stock; batches without an expiry date remain eligible. */
export async function getAvailableStock(
  productId: string,
  today: ISODate = getLocalISODate(),
): Promise<number> {
  requireText(productId, "Product ID");
  if (!isValidISODate(today))
    throw new StockRepositoryError("Today must be a valid YYYY-MM-DD date.");
  const batches = await getStockByProduct(productId);
  return batches
    .filter(
      (batch) =>
        batch.quantity > 0 && (!batch.expiryDate || batch.expiryDate >= today),
    )
    .reduce((total, batch) => total + batch.quantity, 0);
}

/** Retrieves immutable product history, newest first by default. */
export async function getStockHistory(
  productId: string,
  options: StockHistoryOptions = {},
): Promise<StockTransaction[]> {
  requireText(productId, "Product ID");
  const { limit, offset = 0, sortDirection = "desc" } = options;
  if (!Number.isInteger(offset) || offset < 0)
    throw new StockRepositoryError(
      "History offset must be a non-negative integer.",
    );
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0))
    throw new StockRepositoryError(
      "History limit must be a non-negative integer.",
    );
  try {
    await openDexieDatabase();
    const rows = await dexieDb.stockTransactions
      .where("productId")
      .equals(productId)
      .toArray();
    rows.sort((a, b) =>
      sortDirection === "desc"
        ? b.createdAt - a.createdAt
        : a.createdAt - b.createdAt,
    );
    return rows.slice(offset, limit === undefined ? undefined : offset + limit);
  } catch (error) {
    throw new StockRepositoryError(
      "Unable to retrieve stock transaction history.",
      error,
    );
  }
}

/** Returns non-depleted batches expiring from today through the configured day window. */
export async function getExpiringStock(
  days = 30,
  options: { today?: ISODate; productId?: string } = {},
): Promise<StockBatch[]> {
  if (!Number.isInteger(days) || days < 0)
    throw new StockRepositoryError(
      "Expiry window must be a non-negative whole number of days.",
    );
  const today = options.today ?? getLocalISODate();
  if (!isValidISODate(today))
    throw new StockRepositoryError("Today must be a valid YYYY-MM-DD date.");
  const end = new Date(`${today}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + days);
  const endDate = end.toISOString().slice(0, 10);
  try {
    await openDexieDatabase();
    const batches = options.productId
      ? await dexieDb.stockBatches
          .where("productId")
          .equals(options.productId)
          .toArray()
      : await dexieDb.stockBatches.toArray();
    return batches
      .filter(
        (batch) =>
          batch.quantity > 0 &&
          !!batch.expiryDate &&
          batch.expiryDate >= today &&
          batch.expiryDate <= endDate,
      )
      .sort((a, b) => (a.expiryDate ?? "").localeCompare(b.expiryDate ?? ""));
  } catch (error) {
    throw new StockRepositoryError(
      "Unable to retrieve expiring stock batches.",
      error,
    );
  }
}
export interface ProductListOptions {
  pageSize?: number;
  offset?: number;
  sortBy?: "name" | "createdAt" | "updatedAt";
  sortDirection?: "asc" | "desc";
}
export async function getAllStock(options: ProductListOptions) {
  await openDexieDatabase();
  const {
    pageSize = 10,
    offset = 0,
    sortBy = "expiryDate",
    sortDirection = "asc",
  } = options;
  if (!Number.isInteger(offset) || offset < 0)
    throw new Error("Product offset must be a non-negative integer.");
  if (pageSize !== undefined && (!Number.isInteger(pageSize) || pageSize < 0)) {
    throw new Error("Product limit must be a non-negative integer.");
  }
  try {
    const stock = await dexieDb.stockBatches
      .orderBy(sortBy)
      .offset(offset * pageSize)
      .limit(pageSize)
      .toArray();
    console.log("stock :>> ", stock);

    const productids = [];
    const productidmap = {};

    stock.forEach((element, index) => {
      console.log(element);
      if (productidmap[element["productId"]]) {
        productidmap[element["productId"]].push(index);
      } else {
        productidmap[element["productId"]] = [index];
        productids.push(element["productId"]);
      }
    });
    console.log("productids :>> ", productids);

    const products2 = (await dexieDb.products.bulkGet(productids)).filter(
      (product) => product && product.isDeleted === 0,
    );
    products2.forEach((element) => {
      console.log(element);
      productidmap[element.id].forEach((i) => {
        stock[i]["name"] = element.name;
        stock[i]["barcode"] = element?.barcode;
        stock[i]["brand"] = element?.brand;
        stock[i]["imageUrl"] = element?.imageUrl;
        stock[i]["sku"] = element.sku;
        stock[i]["category"] = element?.category;
        // stock[i]["id"] = element.productid
      });
    });
    console.log("stock get all :>> ", stock);
    return stock;
  } catch (error) {
    console.error(error);
    return [];
  }

  // db.orders
  //   .where('[customerId+orderDate]')
  //   .between(['FooCustomer', Dexie.minKey], ['FooCustomer', Dexie.maxKey])
  //   .reverse()
  //   .offset(pageNo * pageSize)
  //   .limit(pageSize)
  //   .toArray();
}
// window.getAllStock = getAllStock;
export async function getSearchStock(search: string) {
  try {
    

  await openDexieDatabase();
  const term = search.trim().toLowerCase();

  if (!term) {
    return [];
  }

  // 1. Find products matching the search.
  // const matchingProducts = await dexieDb.products
  //   .filter((product) => {
  //     if (product.isDeleted) return false;

  //     return [
  //       product.name,
  //       product.nameLowercase,
  //       product.sku,
  //       product.barcode,
  //       product.category,
  //     ].some((value) =>
  //       String(value ?? "").toLowerCase().includes(term)
  //     );
  //   })
  //   .toArray();

  // // 2. Find stock batches matching the search.
  // const matchingBatches = await dexieDb.stockBatches
  //   .filter((batch) =>
  //     String(batch.batchNumber ?? "").toLowerCase().includes(term)
  //   )
  //   .toArray();

  const [matchingProducts, matchingBatches] = await Promise.all([
    dexieDb.products
      .filter((product) => {
        if (product.isDeleted) return false;

        return [
          product.name,
          product.nameLowercase,
          product.sku,
          product.barcode,
          product.category,
        ].some((value) =>
          String(value ?? "")
            .toLowerCase()
            .includes(term),
        );
      })
      .toArray(),

    dexieDb.stockBatches
      .filter((batch) =>
        {return [
          batch.expiryDate || "",
          batch.purchasePrice || "",
          batch.sellingPrice || "",
          batch.id,
        ].some((value) =>
          String(value ?? "")
            .toLowerCase()
            .includes(term),
        );}
      )
      .toArray(),
  ]);

  // 3. Collect all related product IDs.
  const productIds = new Set([
    ...matchingProducts.map((product) => product.id),
    ...matchingBatches.map((batch) => batch.productId),
  ]);

  if (productIds.size === 0) {
    return [];
  }

  // 4. Fetch all related products and stock batches.
  const [products, stockBatches] = await Promise.all([
    dexieDb.products
      .where("id")
      .anyOf([...productIds])
      .filter((product) => !product.isDeleted)
      .toArray(),

    dexieDb.stockBatches
      .where("productId")
      .anyOf([...productIds])
      .toArray(),
  ]);
  const productobj = Object.fromEntries(
    products.map((product) => [product.id, product]),
  );
  console.log('productobj :>> ', productobj);
  const stocks = stockBatches.filter(stock => productobj[stock.productId] !== undefined).map(stock =>  {
    if(productobj[stock.productId]){

    }
    return ({
      ...stock,
      name : productobj[stock.productId].name,
      barcode : productobj[stock.productId].barcode,
      brand : productobj[stock.productId].brand,
      imageUrl : productobj[stock.productId].imageUrl,
      sku : productobj[stock.productId].sku,
      category : productobj[stock.productId].category,
  })})
  console.log('stocks :>> ', stocks);

  return stocks;
    } catch (error) {
    console.error('error :>> ', error);
  }
}
