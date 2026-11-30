"use client";

import { useEffect, useState } from "react";
import { getStockTransactions } from "@/services/stock.service";
import { getStockProductOptions } from "@/services/stock-products.service";
import type { StockTransaction } from "@/typesAndConst/inventory";

export default function StockHistory() {
  const [rows, setRows] = useState<StockTransaction[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    Promise.all([getStockTransactions(), getStockProductOptions()]).then(([transactions, products]) => {
      if (!active) return;
      setRows(transactions);
      setNames(Object.fromEntries(products.map((product) => [product.id, product.name])));
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : "Unable to load stock history.")).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  if (loading) return <p className="text-sm text-muted-foreground">Loading stock history...</p>;
  if (error) return <p role="alert" className="text-sm text-danger">{error}</p>;
  return <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
    <div className="border-b border-border p-5"><h2 className="font-semibold">Stock transaction history</h2><p className="mt-1 text-xs text-muted-foreground">Immutable local audit trail · newest first</p></div>
    {rows.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">No stock transactions have been recorded yet.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead><tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground"><th className="px-5 py-3">Date</th><th className="px-5 py-3">Product</th><th className="px-5 py-3">Type</th><th className="px-5 py-3">Batch</th><th className="px-5 py-3 text-right">Change</th><th className="px-5 py-3">Reason</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id} className="border-b border-border/70"><td className="whitespace-nowrap px-5 py-3 text-muted-foreground">{new Date(row.createdAt).toLocaleString()}</td><td className="px-5 py-3 font-medium">{names[row.productId] ?? row.productId}</td><td className="px-5 py-3 capitalize">{row.type.replace("_", " ")}</td><td className="px-5 py-3 font-mono text-xs">{row.batchId}</td><td className={`px-5 py-3 text-right font-semibold tabular-nums ${row.quantityChange < 0 ? "text-danger" : "text-success"}`}>{row.quantityChange > 0 ? "+" : ""}{row.quantityChange}</td><td className="px-5 py-3 text-muted-foreground">{row.reason || "—"}</td></tr>)}</tbody></table></div>}
  </section>;
}
