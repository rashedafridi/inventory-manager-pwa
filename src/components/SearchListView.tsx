"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { getProducts, searchProducts } from "@/services/products.service";
import { useAuth } from "@/contexts/AuthContext";
import type { DocumentData } from "firebase/firestore";
import BarcodeScanner from "@/components/BarcodeScanner";
import type { StockBatch, Product } from "@/types/inventory";
interface SearchListViewProps {
    error: string | null;
    search?: string;
    setSearch: React.Dispatch<React.SetStateAction<string>>;
    loading: string;
    items: { id: string, category: string, name: string, sku: string, quantity: number, barcode: string }[];
    subtitle?: string;
}

export default function SearchListView({ error, setSearch, search, loading, items, subtitle }: SearchListViewProps) {
    console.log('items------------------------------------- :>> ', items);
    return (<section className="mt-7 rounded-2xl border border-border bg-card p-4 shadow-card sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <label className="relative block w-full sm:max-w-md">
                <span className="sr-only">Search products</span>
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">⌕</span>
                <div className="flex items-center gap-2 max-w-sm" >
                    <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or barcode..." className="w-full rounded-xl border border-input bg-background py-3 pl-9 pr-3 text-sm outline-none focus:border-ring focus:ring-2 focus:ring-ring/20" />
                    <BarcodeScanner
                        className=""
                        onScan={(value) => setSearch(value)}
                        buttonLabel=" 📸 "
                    />
                </div>
            </label>
            <p className="text-xs text-muted-foreground">{subtitle}</p>
        </div>
        {error && <p role="alert" className="mt-4 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
        {loading ? (
            <div className="py-16 text-center text-sm text-muted-foreground" role="status">Loading products...</div>
        ) : items.length === 0 ? (
            <div className="py-16 text-center">
                <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-accent text-2xl text-accent-foreground">▦</div>
                <h2 className="mt-4 font-semibold">{search ? "No matching products" : "Your catalogue is empty"}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{search ? "Try another product name or barcode." : "Add your first product to start building your inventory."}</p>
                {!search && <Link href="/products/new" className="mt-4 inline-flex rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Create a product</Link>}
            </div>
        ) : (
            <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                    <thead>
                        <tr className="border-y border-border text-xs uppercase tracking-wide text-muted-foreground">
                            <th className="px-3 py-3 font-medium">Product</th>
                            <th className="px-3 py-3 font-medium">SKU / Barcode</th>
                            <th className="px-3 py-3 font-medium">Category</th>
                            <th className="px-3 py-3 font-medium">Stock</th>
                            <th className="px-3 py-3 font-medium">EXP--</th>
                            {/* <th className="px-3 py-3 text-right font-medium">Action</th> */}
                        </tr>
                    </thead>
                    <tbody>{items.map((item) => (
                        <tr key={item.id} className="border-b border-border/70 transition hover:bg-muted/40">
                            <td className="px-3 py-3">
                                <div className="flex items-center gap-3">
                                    {item.imageUrl ?
                                        <img src={String(item.imageUrl)} alt="" className="size-11 rounded-xl border border-border object-cover" />
                                        : <div className="flex size-11 items-center justify-center rounded-xl bg-secondary text-lg text-muted-foreground">▦</div>}
                                    <div><Link href={`/products/?=${item.productId}`} className="font-semibold hover:text-primary">{item.name}</Link>
                                        <p className="mt-0.5 text-xs text-muted-foreground">{item.brand || "No brand"}</p>
                                    </div>
                                </div>
                            </td>
                            <td className="px-3 py-3"><p>{item.sku || "—"}</p><p className="mt-0.5 text-xs text-muted-foreground">{item.barcode || "—"}</p></td>
                            <td className="px-3 py-3"><p>{item.category || "—"}</p></td>
                            <td className="px-3 py-3"><p>{item.quantity || "0"}</p><p className="mt-0.5 text-xs text-muted-foreground">{`Selling Price ${item?.sellingPrice || "0"}`}</p><p className="mt-0.5 text-xs text-muted-foreground">{`Purchase Price ${item?.purchasePrice || "0"}`}</p></td>
                            <td className="px-3 py-3 ">{item.expiryDate}</td>
                            {/* <td className="px-3 py-3 text-right"><Link href={`/products/${item.id}`} className="font-semibold text-primary hover:underline">View</Link>{isAdmin && <span className="px-2 text-muted-foreground">·</span>}{isAdmin && <Link href={`/stock/${item.id}/edit`} className="font-semibold text-primary hover:underline">Edit</Link>}</td> */}
                        </tr>
                    ))}</tbody>
                </table>
            </div>
        )}
    </section>)
}