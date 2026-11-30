"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getStockProductOptions } from "@/services/stock-products.service";
import { getStockDashboardData, type StockDashboardData } from "@/services/stock-dashboard.service";
// import {addProduct0, setProduct0} from "@/repositories/products.repository";
function Metric({ label, value, detail, tone = "default" }: { label: string; value: string | number; detail: string; tone?: "default" | "warning" | "danger" }) {
  const color = tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-foreground";
  return <section className="rounded-2xl border border-border bg-card p-5 shadow-card"><p className="text-sm text-muted-foreground">{label}</p><p className={`mt-3 text-3xl font-bold tracking-tight tabular-nums ${color}`}>{value}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></section>;
}

export default function StockDashboard() {
  const [data, setData] = useState<StockDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await getStockProductOptions();
        const result = await getStockDashboardData();
        if (active) setData(result);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Unable to load inventory dashboard.");
      } finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, []);

  if (loading) return <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 text-sm text-muted-foreground">Loading inventory dashboard...</main>;
  if (error) return <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10"><p role="alert" className="text-sm text-danger">{error}</p></main>;
  if (!data) return null;
  const maxCategory = Math.max(1, ...data.categoryTotals.map((item) => item.quantity));
  // window.addProduct0 = addProduct0;
  // window.setProduct0 = setProduct0;
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Inventory overview</p><h1 className="mt-2 text-3xl font-bold tracking-tight">Stock dashboard</h1><p className="mt-1 text-sm text-muted-foreground">A live view of locally recorded inventory and pending operations.</p></div>
        <div className="flex flex-wrap gap-2"><Link href="/stock/in" className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">＋ Stock in</Link><Link href="/stock/out" className="rounded-xl border border-border px-4 py-2.5 text-sm font-semibold hover:bg-muted">− Stock out</Link><Link href="/stock/adjustment" className="rounded-xl border border-border px-4 py-2.5 text-sm font-semibold hover:bg-muted">Adjust</Link><Link href="/stock/history" className="rounded-xl border border-border px-4 py-2.5 text-sm font-semibold hover:bg-muted">History</Link><Link href="/notifications" className="rounded-xl border border-border px-4 py-2.5 text-sm font-semibold hover:bg-muted">Notifications</Link></div>
      </div>
      <section className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Active products" value={data.productCount} detail="Products in local cache"/>
        <Metric label="Total stock units" value={data.totalUnits.toLocaleString()} detail="Sum of batch quantities"/>
        <Metric label="Low-stock products" value={data.lowStock.length} detail="At or below configured threshold" tone={data.lowStock.length ? "warning" : "default"}/>
        <Metric label="Expiry attention" value={data.expiry.length} detail="Expired or expiring within 30 days" tone={data.expiry.length ? "danger" : "default"}/>
      </section>

      <section className="mt-6 grid gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
          <div className="flex items-center justify-between"><div><h2 className="font-semibold">Stock by category</h2><p className="mt-1 text-xs text-muted-foreground">Units currently held across batches</p></div><span className="text-xs text-muted-foreground">Top 6</span></div>
          {data.categoryTotals.length === 0 ? <p className="mt-8 text-sm text-muted-foreground">No stock data yet. Receive your first batch to see the chart.</p> : <div className="mt-6 space-y-4">{data.categoryTotals.map((item) => <div key={item.category}><div className="mb-1.5 flex justify-between gap-3 text-sm"><span className="font-medium">{item.category}</span><span className="tabular-nums text-muted-foreground">{item.quantity}</span></div><div className="h-2.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(item.quantity / maxCategory) * 100}%` }}/></div></div>)}</div>}
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
          <div className="flex items-center justify-between"><div><h2 className="font-semibold">Low-stock alerts</h2><p className="mt-1 text-xs text-muted-foreground">Products requiring replenishment</p></div><Link href="/products" className="text-xs font-semibold text-primary">Products →</Link></div>
          {data.lowStock.length === 0 ? <p className="mt-8 text-sm text-muted-foreground">All tracked products are above their low-stock thresholds.</p> : <div className="mt-4 divide-y divide-border">{data.lowStock.slice(0, 6).map((item) => <div key={item.productId} className="flex items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium">{item.name}</p><p className="text-xs text-muted-foreground">Threshold: {item.threshold}</p></div><span className="rounded-full bg-warning/15 px-3 py-1 text-sm font-semibold text-warning">{item.quantity} left</span></div>)}</div>}
        </div>
      </section>

      <section className="mt-6 rounded-2xl border border-border bg-card p-5 shadow-card">
        <div className="flex items-center justify-between"><div><h2 className="font-semibold">Expiry watchlist</h2><p className="mt-1 text-xs text-muted-foreground">Batches already expired or expiring soon</p></div><Link href="/expiry" className="text-xs font-semibold text-primary">View all →</Link></div>
        {data.expiry.length === 0 ? <p className="mt-6 text-sm text-muted-foreground">No batches need expiry attention.</p> : <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[540px] text-left text-sm"><thead><tr className="border-b border-border text-xs text-muted-foreground"><th className="py-3">Product</th><th className="py-3">Batch</th><th className="py-3">Expiry</th><th className="py-3 text-right">Quantity</th></tr></thead><tbody>{data.expiry.slice(0, 6).map(({ batch, productName, status, daysRemaining }) => <tr key={batch.id} className="border-b border-border/70"><td className="py-3 font-medium">{productName}</td><td className="py-3">{batch.batchNumber}</td><td className="py-3"><span className={status === "expired" ? "text-danger" : "text-warning"}>{batch.expiryDate} · {status === "expired" ? "Expired" : `${daysRemaining} days`}</span></td><td className="py-3 text-right tabular-nums">{batch.quantity}</td></tr>)}</tbody></table></div>}
      </section>

      <section className="mt-6 rounded-2xl border border-border bg-card p-5 shadow-card">
        <div className="flex items-center justify-between"><div><h2 className="font-semibold">Recent stock movements</h2><p className="mt-1 text-xs text-muted-foreground">Latest recorded inventory activity</p></div><Link href="/stock/history" className="text-xs font-semibold text-primary">Full history →</Link></div>
        {data.recentTransactions.length === 0 ? <p className="mt-6 text-sm text-muted-foreground">No stock movements recorded yet.</p> : <div className="mt-3 divide-y divide-border">{data.recentTransactions.map((transaction) => <div key={transaction.id} className="flex items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium">{transaction.type.replace("_", " ")}</p><p className="mt-0.5 text-xs text-muted-foreground">{transaction.reason || "Stock operation"} · {new Date(transaction.createdAt).toLocaleDateString()}</p></div><span className={`text-sm font-semibold tabular-nums ${transaction.quantityChange < 0 ? "text-danger" : "text-success"}`}>{transaction.quantityChange > 0 ? "+" : ""}{transaction.quantityChange}</span></div>)}</div>}
      </section>
    </main>
  );
}
