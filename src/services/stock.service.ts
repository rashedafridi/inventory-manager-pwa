import type { StockBatch, StockTransaction } from "@/types/inventory";
import {
  addStock,
  adjustStock as adjustLocalStock,
  getStockByProduct,
  removeStock,
  getAllStock,
  getSearchStock,
  ProductListOptions,
} from "@/repositories/stock.repository";
import { dexieDb, openDexieDatabase } from "@/lib/dexie/db";
import { getQueueCount } from "@/lib/sync/queue";

export interface StockInInput {
  productId: string;
  batchNumber: string;
  quantity: number;
  expiryDate: string;
  userId: string;
  operationId?: string;
  purchasePrice: number;
  sellingPrice: number;
}

export interface StockOutInput {
  productId: string;
  quantity: number;
  userId: string;
  reason?: string;
  operationId?: string;
}

export interface StockAdjustmentInput {
  productId: string;
  batchId: string;
  newQuantity: number;
  userId: string;
  reason: string;
  operationId?: string;
  purchasePrice: number;
  sellingPrice: number;
}

/** Compatibility service: all writes now use the canonical OFF-05 Dexie repository. */
export async function stockIn(
  input: StockInInput,
): Promise<{ transactionId: string; batchId: string; duplicate: boolean }> {
  const result = await addStock({ ...input, expiryDate: input.expiryDate });
  return {
    transactionId: result.transactionIds[0],
    batchId: result.batchIds[0],
    duplicate: result.duplicate,
  };
}

export async function stockOut(
  input: StockOutInput,
): Promise<{
  transactionIds: string[];
  allocations: Array<{ batchId: string; quantity: number }>;
  duplicate: boolean;
}> {
  const result = await removeStock(input);
  const transactions = await Promise.all(
    result.transactionIds.map((id) => dexieDb.stockTransactions.get(id)),
  );
  return {
    transactionIds: result.transactionIds,
    allocations: transactions
      .filter((item): item is StockTransaction => Boolean(item))
      .map((item) => ({ batchId: item.batchId, quantity: item.quantity })),
    duplicate: result.duplicate,
  };
}

export async function adjustStock(
  input: StockAdjustmentInput,
): Promise<{
  transactionId: string;
  quantityChange: number;
  duplicate: boolean;
}> {
  const result = await adjustLocalStock(input);
  return {
    transactionId: result.transactionIds[0],
    quantityChange: result.quantityChange,
    duplicate: result.duplicate,
  };
}

export async function getStockBatches(
  productId?: string,
): Promise<StockBatch[]> {
  await openDexieDatabase();
  return productId
    ? getStockByProduct(productId)
    : dexieDb.stockBatches.toArray();
}
// get all
export async function getAllStockBatches(
  pageSize: number = 50,
): Promise<StockBatch[]> {
  await openDexieDatabase();

  // return productId ? getStockByProduct(productId) : dexieDb.stockBatches.toArray();
  return [];
}

export async function getStockTransactions(
  productId?: string,
): Promise<StockTransaction[]> {
  await openDexieDatabase();
  const transactions = productId
    ? await dexieDb.stockTransactions
        .where("productId")
        .equals(productId)
        .toArray()
    : await dexieDb.stockTransactions.toArray();
  return transactions.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getPendingStockSyncCount(): Promise<number> {
  const queue = await getQueueCount();
  return queue.pending + queue.processing + queue.failed;
}

export async function getAllLocalStock(options: ProductListOptions) {
  return getAllStock(options);
}
export async function searchStocks(search: string) {
  return getSearchStock(search);
  
}
