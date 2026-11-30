import { dexieDb, openDexieDatabase } from "@/lib/dexie/db";
import { calculateExpiryStatus } from "@/services/expiry.service";
import { getLocalISODate } from "@/services/stock-validation";
import type { StockBatch, StockTransaction } from "@/typesAndConst/inventory";

export interface StockDashboardData {
  productCount: number;
  totalUnits: number;
  lowStock: Array<{ productId: string; name: string; quantity: number; threshold: number }>;
  expiry: Array<{ batch: StockBatch; productName: string; status: string; daysRemaining: number | null }>;
  recentTransactions: StockTransaction[];
  categoryTotals: Array<{ category: string; quantity: number }>;
}

export async function getStockDashboardData(options: { today?: string; warningDays?: number } = {}): Promise<StockDashboardData> {
  await openDexieDatabase();
  const [products, batches, transactions] = await Promise.all([
    dexieDb.products.toArray(),
    dexieDb.stockBatches.toArray(),
    dexieDb.stockTransactions.toArray(),
  ]);
  const activeProducts = products.filter((product) => !product.isDeleted);
  const activeIds = new Set(activeProducts.map((product) => product.id));
  const activeBatches = batches.filter((batch) => activeIds.has(batch.productId));
  const quantities = new Map<string, number>();
  const today = options.today ?? getLocalISODate();
  for (const batch of activeBatches) {
    // Expired units remain part of physical stock totals but are not considered sellable for low-stock calculations.
    if (!batch.expiryDate || batch.expiryDate >= today) {
      quantities.set(batch.productId, (quantities.get(batch.productId) ?? 0) + batch.quantity);
    }
  }

  const lowStock = activeProducts
    .map((product) => ({
      productId: product.id,
      name: product.name,
      quantity: quantities.get(product.id) ?? 0,
      threshold: product.lowStockThreshold,
    }))
    .filter((item) => item.threshold > 0 && item.quantity <= item.threshold)
    .sort((a, b) => a.quantity - b.quantity);

  const productNames = new Map(activeProducts.map((product) => [product.id, product.name]));
  const expiry = activeBatches
    .filter((batch) => batch.quantity > 0)
    .map((batch) => {
      const assessment = calculateExpiryStatus(batch.expiryDate, options);
      return { batch, productName: productNames.get(batch.productId) ?? "Unknown product", status: assessment.status, daysRemaining: assessment.daysRemaining };
    })
    .filter((item) => item.status === "expired" || item.status === "expiring_soon")
    .sort((a, b) => (a.daysRemaining ?? Infinity) - (b.daysRemaining ?? Infinity));

  const categoryMap = new Map<string, number>();
  for (const product of activeProducts) {
    const category = product.category?.trim() || "Uncategorized";
    categoryMap.set(category, (categoryMap.get(category) ?? 0) + (quantities.get(product.id) ?? 0));
  }

  return {
    productCount: activeProducts.length,
    totalUnits: activeBatches.reduce((sum, batch) => sum + batch.quantity, 0),
    lowStock,
    expiry,
    recentTransactions: transactions.sort((a, b) => b.createdAt - a.createdAt).slice(0, 8),
    categoryTotals: [...categoryMap.entries()].map(([category, quantity]) => ({ category, quantity })).sort((a, b) => b.quantity - a.quantity).slice(0, 6),
  };
}
