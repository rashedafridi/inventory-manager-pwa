import type { ISODate, StockBatch } from "@/types/inventory";
import { getLocalISODate, isValidISODate } from "@/services/stock-validation";

export type ExpiryStatus = "expired" | "expiring_soon" | "healthy" | "no_expiry";

export interface ExpiryAssessment {
  status: ExpiryStatus;
  daysRemaining: number | null;
  label: string;
}

export function calculateExpiryStatus(
  expiryDate: ISODate | null | undefined,
  options: { today?: ISODate; warningDays?: number } = {}
): ExpiryAssessment {
  if (!expiryDate) return { status: "no_expiry", daysRemaining: null, label: "No expiry date" };
  if (!isValidISODate(expiryDate)) throw new Error("Batch contains an invalid expiry date.");
  const today = options.today ?? getLocalISODate();
  if (!isValidISODate(today)) throw new Error("Current date must use YYYY-MM-DD.");
  const daysRemaining = Math.round(
    (Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000
  );
  if (daysRemaining < 0) return { status: "expired", daysRemaining, label: `Expired ${Math.abs(daysRemaining)} days ago` };
  if (daysRemaining <= (options.warningDays ?? 30)) return { status: "expiring_soon", daysRemaining, label: daysRemaining === 0 ? "Expires today" : `Expires in ${daysRemaining} days` };
  return { status: "healthy", daysRemaining, label: `Expires in ${daysRemaining} days` };
}

export function getExpiryBatches(
  batches: StockBatch[],
  options: { today?: ISODate; warningDays?: number } = {}
) {
  return batches
    .filter((batch) => batch.quantity > 0)
    .map((batch) => ({ ...batch, expiry: calculateExpiryStatus(batch.expiryDate, options) }))
    .filter((batch) => batch.expiry.status === "expired" || batch.expiry.status === "expiring_soon")
    .sort((a, b) => (a.expiry.daysRemaining ?? Infinity) - (b.expiry.daysRemaining ?? Infinity));
}
