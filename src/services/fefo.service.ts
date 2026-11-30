import type { ISODate, StockBatch } from "@/typesAndConst/inventory";;
import { getLocalISODate } from "@/services/stock-validation";

export interface FefoAllocation {
  batch: StockBatch;
  quantity: number;
}

/** Allocate from the earliest valid expiry first; undated batches are used last. */
export function allocateFefo(
  batches: StockBatch[],
  requestedQuantity: number,
  today: ISODate = getLocalISODate()
): FefoAllocation[] {
  if (!Number.isInteger(requestedQuantity) || requestedQuantity <= 0) {
    throw new Error("Quantity must be a whole number greater than zero.");
  }
  const eligible = batches
    .filter((batch) => batch.quantity > 0 && (!batch.expiryDate || batch.expiryDate >= today))
    .sort((a, b) => {
      if (!a.expiryDate && !b.expiryDate) return a.createdAt - b.createdAt;
      if (!a.expiryDate) return 1;
      if (!b.expiryDate) return -1;
      return a.expiryDate.localeCompare(b.expiryDate) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
    });

  const available = eligible.reduce((sum, batch) => sum + batch.quantity, 0);
  if (available < requestedQuantity) {
    throw new Error(`Insufficient available stock. Requested ${requestedQuantity}, available ${available}.`);
  }

  let remaining = requestedQuantity;
  const allocations: FefoAllocation[] = [];
  for (const batch of eligible) {
    if (remaining === 0) break;
    const quantity = Math.min(batch.quantity, remaining);
    allocations.push({ batch, quantity });
    remaining -= quantity;
  }
  return allocations;
}
