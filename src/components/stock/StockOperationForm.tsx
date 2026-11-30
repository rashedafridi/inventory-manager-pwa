"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { getStockProductOptions } from "@/services/stock-products.service";
import { searchProducts } from "@/services/products.service";
import { adjustStock, getStockBatches, stockIn, stockOut } from "@/services/stock.service";
import type { InventoryProductCache } from "@/lib/db";
import type { StockBatch } from "@/typesAndConst/inventory";
import { log } from "@/utils/log";
import BarcodeScanner from "@/components/BarcodeScanner";

type Mode = "in" | "out" | "adjust";
const inputClass = "mt-1.5 w-full rounded-xl border border-input bg-background px-3.5 py-3 text-sm outline-none focus:border-ring focus:ring-2 focus:ring-ring/20";
const labelClass = "block text-sm font-medium";

export default function StockOperationForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const { user } = useAuth();
  const [products, setProducts] = useState<InventoryProductCache[]>([]);
  const [batches, setBatches] = useState<StockBatch[]>([]);
  const [productId, setProductId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [batchNumber, setBatchNumber] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [purchasePrice, setPurchasePrice] = useState("1");
  const [sellingPrice, setSellingPrice] = useState("1");
  const [expiryDate, setExpiryDate] = useState("");
  const [reason, setReason] = useState(mode === "out" ? "Stock issued" : "Physical stock count");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [searchTerm, setSearchTerm] = useState("");
  const [searchResults, setSearchResults] = useState<InventoryProductCache[]>([]);
  const [searching, setSearching] = useState(false);
  const [showResults, setShowResults] = useState(false);

  useEffect(() => {
    let active = true;
    getStockProductOptions().then((items) => {
      if (!active) return;
      setProducts(items);
      if (items[0]) setProductId(items[0].id);
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : "Unable to load products."));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!productId) { setBatches([]); return; }
    let active = true;
    getStockBatches(productId).then((items) => {
      if (!active) return;
      setBatches(items);
      setBatchId((current) => items.some((item) => item.id === current) ? current : items[0]?.id ?? "");
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : "Unable to load batches."));
    return () => { active = false; };
  }, [productId, success]);

  const selectedProduct = useMemo(() => products.find((item) => item.id === productId), [products, productId]);
  const title = mode === "in" ? "Receive stock" : mode === "out" ? "Issue stock" : "Adjust stock";
  const description = mode === "in"
    ? "Create a batch with its own expiry date. The batch and transaction are saved together."
    : mode === "out"
      ? "Stock is automatically issued from the earliest-expiring eligible batches first."
      : "Set the physically counted quantity for one batch. The difference is recorded as an adjustment.";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    log.log('{ productId, batchNumber, quantity: numericQuantity, expiryDate, userId: user.uid } :>> ', { productId, batchNumber, quantity: Number(quantity), expiryDate, userId: user.uid });
    // return
    if (busy || !user) return;
    setBusy(true); setError(""); setSuccess("");
    try {
      const numericQuantity = Number(quantity);
      // JavaScript compares strings lexicographically, and ISO date strings sort chronologically.
      if (mode !== "out" && expiryDate && expiryDate < new Date().toLocaleDateString("en-CA")) {
        throw new Error("Expiry date cannot be earlier than today.");
      }
      // return
      if (mode === "in") {

        await stockIn({ productId, batchNumber, quantity: numericQuantity, expiryDate, userId: user.uid, sellingPrice: Number(sellingPrice), purchasePrice: Number(purchasePrice) });
      } else if (mode === "out") {
        await stockOut({ productId, quantity: numericQuantity, userId: user.uid, reason });
      } else {
        await adjustStock({ productId, batchId, newQuantity: numericQuantity, userId: user.uid, sellingPrice: Number(sellingPrice), purchasePrice: Number(purchasePrice), reason });
      }
      setSuccess(mode === "in" ? "Stock received and saved to the local sync queue." : mode === "out" ? "Stock issued successfully using FEFO allocation." : "Stock adjustment recorded successfully.");
      if (mode === "in") { setBatchNumber(""); setQuantity("1"); setExpiryDate(""); }
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Stock operation failed. Please try again.");
    } finally { setBusy(false); }
  }

  async function handleProductSearch(value: string) {
    setSearchTerm(value);

    if (!value.trim()) {
      setSearchResults([]);
      setShowResults(false);
      return;
    }

    setSearching(true);

    try {
      const results = await searchProducts(value, 20);
      setSearchResults(results);
      setShowResults(true);
    } catch (error) {
      log.error("Product search failed:", error);
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6">
      <a href="/dashboard" className="text-sm font-semibold text-muted-foreground hover:text-primary">← Dashboard</a>
      <header className="mt-5">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Inventory operations</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{description}</p>
      </header>
      <form onSubmit={submit} className="mt-7 space-y-5 rounded-2xl border border-border bg-card p-5 shadow-card sm:p-7">
        {/* <label className={labelClass}>Product
          <select className={inputClass} value={productId} onChange={(e) => setProductId(e.target.value)} required>
            {products.length === 0 && <option value="">No cached products</option>}
            {products.map((product) => <option key={product.id} value={product.id}>{product.name} · {product.sku}</option>)}
          </select>
          {selectedProduct && <span className="mt-1 block text-xs text-muted-foreground">Unit: {selectedProduct.unit}</span>}
        </label> */}
        <label className={labelClass}>
          Product
          <div className="relative">
            <div className="flex items-center gap-2" >
              <input
                type="search"
                className={`w-auto ${inputClass}`}
                placeholder="Search product by name, SKU or barcode..."
                value={searchTerm}
                onChange={(e) => handleProductSearch(e.target.value)}
                onFocus={() => {
                  if (searchTerm.trim()) setShowResults(true);
                }}
                required={!productId}
              />
              <BarcodeScanner
                onScan={(value) => {
                  setProductId("");
                  handleProductSearch(value);
                }}
                buttonLabel="📸"
                className=" mt-1.5"
              /></div>

            {searching && (
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                Searching...
              </span>
            )}

            {showResults && (
              <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border bg-background shadow-lg">
                {searchResults.length === 0 ? (
                  <p className="p-3 text-sm text-muted-foreground">
                    No products found.
                  </p>
                ) : (
                  searchResults.map((product) => (
                    <button
                      key={product.id}
                      type="button"
                      className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-muted"
                      onClick={() => {
                        setProductId(product.id);
                        setSearchTerm(
                          `${product.name} · ${product.sku}`
                        );
                        setShowResults(false);
                      }}
                    >
                      <span className="text-sm font-medium">
                        {product.name}
                      </span>

                      <span className="text-xs text-muted-foreground">
                        SKU: {product.sku} · Barcode: {product.barcode}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>


          {selectedProduct && (
            <span className="mt-1 block text-xs text-muted-foreground">
              Unit: {selectedProduct.unit}
            </span>
          )}
        </label>



        {mode === "in" && <>
          <label className={labelClass}>Batch number
            <input className={inputClass} value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} maxLength={200} placeholder="e.g. BATCH-2026-001" />
          </label>
          <label className={labelClass}>Expiry date
            <input className={inputClass} type="date" min={new Date().toLocaleDateString("en-CA")} value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} required />
          </label>
        </>}

        {mode === "adjust" && <>
          <label className={labelClass}>Batch
            <select className={inputClass} value={batchId} onChange={(e) => {
              setBatchId(e.target.value)
              const option = e.target.selectedOptions[0];
              log.log('option -----:>> ', option);
              setPurchasePrice(option.dataset.purchaseprice || "0")
              setSellingPrice(option.dataset.sellingprice || "0")
              setQuantity(option.dataset.quantity || "1")

            }} required>
              {batches.map((batch) => <option key={batch.id} value={batch.id} data-quantity={batch.quantity} data-sellingprice={batch.sellingPrice} data-purchaseprice={batch.purchasePrice} >{batch.batchNumber} · Current: {batch.quantity}</option>)}
            </select>
          </label>
          <p className="text-xs text-muted-foreground">Enter the new physical count, not the amount to add or remove.</p>
        </>}

        <label className={labelClass}>{mode === "adjust" ? "New counted quantity" : "Quantity"}
          <input className={inputClass} type="number" min={mode === "adjust" ? "0" : "1"} step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
        </label>
        <label className={labelClass}>{mode === "adjust" ? "Adjust Unit Purchase Price" : "Unit Purchase Price"}
          <input className={inputClass} type="number" step="0.01" min={mode === "adjust" ? "0" : "1"} value={purchasePrice} onChange={(e) => setPurchasePrice(e.target.value)} required />
        </label>
        <label className={labelClass}>{mode === "adjust" ? "Adjust Unit Selling Price" : "Unit Selling Price"}
          <input className={inputClass} type="number" step="0.01" min={mode === "adjust" ? "0" : "1"} value={sellingPrice} onChange={(e) => setSellingPrice(e.target.value)} required />
        </label>

        {mode !== "in" && <label className={labelClass}>{mode === "adjust" ? "Adjustment reason" : "Issue reason"}
          <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={240} required />
        </label>}

        {error && <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">{error}</p>}
        {success && <p role="status" className="rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">{success}</p>}
        <button type="submit" disabled={busy || !user || products.length === 0 || (mode === "adjust" && batches.length === 0)} className="w-full rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
          {busy ? "Saving operation..." : title}
        </button>
        <p className="text-xs leading-5 text-muted-foreground">Changes are committed locally with their immutable transaction history and sync queue entries. Cloud synchronization runs automatically when you are online.</p>
      </form>
    </main>
  );
}
