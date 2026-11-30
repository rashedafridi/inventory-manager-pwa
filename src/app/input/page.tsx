"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import BarcodeScanner from "@/components/BarcodeScanner";
import { useAuth } from "@/contexts/AuthContext";
import { createProduct } from "@/services/products.service";
import { stockIn } from "@/services/stock.service";

export default function ProductInputPage() {
  const router = useRouter();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [formData, setFormData] = useState({ sku: "", name: "", category: "Powder", quantity: 1, batchNumber: "", expiryDate: "" });

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || busy) return;
    setBusy(true);
    setError("");
    try {
      const productId = await createProduct({ name: formData.name, sku: formData.sku, barcode: formData.sku, category: formData.category, unit: "piece", userId: user.uid });
      await stockIn({ productId, batchNumber: formData.batchNumber, quantity: Number(formData.quantity), expiryDate: formData.expiryDate, userId: user.uid });
      router.push("/dashboard");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save the stock item.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-lg p-4">
      <h1 className="mb-4 text-xl font-bold">Input Stock & Expiry</h1>
      <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border border-border bg-card p-5">
        <div>
          <label className="mb-1 block text-sm font-medium">SKU / Barcode</label>
          <div className="flex gap-2">
            <input type="text" required value={formData.sku} onChange={(event) => setFormData({ ...formData, sku: event.target.value })} className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" placeholder="Scan or enter SKU" />
            <BarcodeScanner buttonLabel="Scan" onScan={(code) => setFormData((previous) => ({ ...previous, sku: code }))} />
          </div>
        </div>
        <label className="block text-sm font-medium">Product Name
          <input type="text" required value={formData.name} onChange={(event) => setFormData({ ...formData, name: event.target.value })} className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm font-medium">Quantity
            <input type="number" min="1" step="1" required value={formData.quantity} onChange={(event) => setFormData({ ...formData, quantity: Number(event.target.value) })} className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" />
          </label>
          <label className="block text-sm font-medium">Batch Number
            <input type="text" required value={formData.batchNumber} onChange={(event) => setFormData({ ...formData, batchNumber: event.target.value })} className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" />
          </label>
        </div>
        <label className="block text-sm font-medium">Expiry Date
          <input type="date" required value={formData.expiryDate} onChange={(event) => setFormData({ ...formData, expiryDate: event.target.value })} className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button type="submit" disabled={busy || !user} className="w-full rounded-lg bg-primary py-2.5 font-bold text-primary-foreground disabled:opacity-50">{busy ? "Saving locally…" : "Save Stock Item"}</button>
        <p className="text-xs text-muted-foreground">The product, batch, stock transaction and sync queue are saved locally in one offline-first workflow.</p>
      </form>
    </main>
  );
}
