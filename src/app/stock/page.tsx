"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { getAllLocalStock, searchStocks } from "@/services/stock.service";
import { useAuth } from "@/contexts/AuthContext";
// import type { DocumentData } from "firebase/firestore";
// import BarcodeScanner from "@/components/BarcodeScanner";
import SearchListView from "@/components/SearchListView";
import type { StockBatch } from "@/types/inventory";

interface stock {id: string, category: string, name: string, sku: string, quantity: number, barcode:string}

// type ProductRow = DocumentData & { id: string; name: string; sku?: string; brand?: string; category?: string; barcode?: string; imageUrl?: string | null; totalStock?: number };
// export default function StockPage() { redirect("/dashboard"); }
export default function StockPage() { 
      const { profile, isAdmin } = useAuth();
      const [stock, setStock] = useState<stock[]>([]);
      const [search, setSearch] = useState("");
      const [loading, setLoading] = useState(true);
      const [error, setError] = useState<string | null>(null);

      useEffect(() => {
        let active = true;
        const timer = window.setTimeout(async () => {
          setLoading(true);
          setError(null);
          try {
            const result : stock[] = search.trim() !== "" ? await searchStocks(search) : await getAllLocalStock({pageSize:50});
            if (active) setStock( result );
          } catch (loadError) {
            if (active) setError(loadError instanceof Error ? loadError.message : "Unable to load products.");
          } finally {
            if (active) setLoading(false);
          }
        }, search.trim() ? 250 : 0);
        return () => { active = false; window.clearTimeout(timer); };
      }, [search]);
    
      const subtitle = useMemo(() => `${stock.length} ${stock.length === 1 ? "stock" : "stocks"} shown`, [stock.length]);
    
    
      return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-primary">Inventory</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight">stock</h1>
          <p className="mt-1 text-sm text-muted-foreground">Browse and manage your stock.</p>
        </div>
        {profile?.isActive && <Link href="stock/in" className="inline-flex items-center justify-center rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground shadow-sm transition hover:opacity-90">+ Add stock</Link>}
      </div>
      <SearchListView error={error} setSearch={setSearch} search={search} loading={loading} items={stock} subtitle={subtitle} />
    </main>
  );
}
