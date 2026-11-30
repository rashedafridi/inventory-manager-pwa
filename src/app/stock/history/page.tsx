import Link from "next/link";
import StockHistory from "@/components/stock/StockHistory";
export default function StockHistoryPage() {
  return <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6"><Link href="/dashboard" className="text-sm font-semibold text-muted-foreground hover:text-primary">← Dashboard</Link><h1 className="mt-4 text-3xl font-bold tracking-tight">Stock history</h1><p className="mt-2 text-sm text-muted-foreground">Review every stock receipt, issue and adjustment.</p><div className="mt-7"><StockHistory /></div></main>;
}
