"use client";

import { useEffect, useState } from "react";
import { getStockBatches } from "@/services/stock.service";
import { getStockProductOptions } from "@/services/stock-products.service";
import { getExpiryBatches } from "@/services/expiry.service";
import type { StockBatch } from "@/types/inventory";

export default function ExpiryListing() {
  const [rows, setRows] = useState<Array<StockBatch & { expiry: { status: string; daysRemaining: number | null; label: string } }>>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    Promise.all([getStockBatches(), getStockProductOptions()]).then(([batches, products]) => {
      if (!active) return;
      const activeIds = new Set(products.map((product) => product.id));
      setRows(getExpiryBatches(batches.filter((batch) => activeIds.has(batch.productId))));
      setNames(Object.fromEntries(products.map((product) => [product.id, product.name])));
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : "Unable to load expiry batches.")).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  if (loading) return <p className="text-sm text-muted-foreground">Loading expiry information...</p>;
  if (error) return <p role="alert" className="text-sm text-danger">{error}</p>;
  return <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
    <div className="border-b border-border p-5"><h2 className="font-semibold">Expiry tracking</h2><p className="mt-1 text-xs text-muted-foreground">Expired and next-30-day batches, ordered by expiry date</p></div>
    {rows.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">No expired or soon-to-expire stock batches.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-sm"><thead><tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground"><th className="px-5 py-3">Product</th><th className="px-5 py-3">Batch number</th><th className="px-5 py-3">Expiry date</th><th className="px-5 py-3">Status</th><th className="px-5 py-3 text-right">Remaining</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id} className="border-b border-border/70"><td className="px-5 py-3 font-medium">{names[row.productId] ?? row.productId}</td><td className="px-5 py-3">{row.batchNumber}</td><td className="px-5 py-3">{row.expiryDate}</td><td className="px-5 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${row.expiry.status === "expired" ? "bg-danger/15 text-danger" : "bg-warning/15 text-warning"}`}>{row.expiry.label}</span></td><td className="px-5 py-3 text-right tabular-nums">{row.quantity}</td></tr>)}</tbody></table></div>}
  </section>;
}
