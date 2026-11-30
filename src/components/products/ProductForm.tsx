"use client";

import { useState, useEffect, type FormEvent } from "react";
import type { ProductFormInput } from "@/services/product-validation";
import BarcodeScanner from "@/components/BarcodeScanner";
export interface ProductFormValues extends ProductFormInput {
  imageFile?: File | null;
}

interface ProductFormProps {
  initialValues?: ProductFormValues;
  submitLabel: string;
  onSubmit: (values: ProductFormValues) => Promise<void>;
}

const inputClass = "mt-1.5 w-full rounded-xl border border-input bg-background px-3.5 py-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/20";
const labelClass = "block text-sm font-medium text-card-foreground";

export default function ProductForm({ initialValues, submitLabel, onSubmit }: ProductFormProps) {
  const [values, setValues] = useState<ProductFormValues>({
    name: "", brand: "", barcode: "", category: "", description: "",
    imageUrl: "", sku: "", unit: "piece", lowStockThreshold: 0,
    ...initialValues,
  });
  useEffect(() => {
    setValues((current) => ({ ...current, ...initialValues } as ProductFormValues))
  }, [initialValues])
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imageName, setImageName] = useState("");

  function update<K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value } as ProductFormValues));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(values);
    } catch (submitError) {
      console.error("submitError", submitError);
      setError(submitError instanceof Error ? submitError.message : "Unable to save this product.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <section className="rounded-2xl border border-border bg-card p-5 shadow-card sm:p-6">
        <div className="mb-5">
          <h2 className="text-base font-semibold">Product information</h2>
          <p className="mt-1 text-sm text-muted-foreground">Add the details used to identify and organize this item.</p>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <label className={labelClass}>
            Product name <span className="text-danger">*</span>
            <input className={inputClass} value={values.name} onChange={(e) => update("name", e.target.value)} maxLength={120} required placeholder="e.g. Organic green tea" />
          </label>
          <label className={labelClass}>
            Brand
            <input className={inputClass} value={values.brand ?? ""} onChange={(e) => update("brand", e.target.value)} placeholder="e.g. Nature's Choice" />
          </label>
          <label className={labelClass}>
            Barcode / QR value
            <div className="flex items-center gap-2 max-w-sm" >
              {/* <input className={inputClass} value={values.barcode ?? ""} onChange={(e) => update("barcode", e.target.value)} maxLength={128} placeholder="Scan or enter barcode" /> */}
              <input className={`w-full ${inputClass}`} value={values.barcode ?? ""} onChange={(e) => update("barcode", e.target.value)} placeholder="Scan or enter barcode" />
              <BarcodeScanner
                onScan={(value) => update("barcode", value)}
                buttonLabel=" 📸 "
                className="mt-1.5"
              />
            </div>

          </label>
          <label className={labelClass}>
            Category
            <input className={inputClass} value={values.category ?? ""} onChange={(e) => update("category", e.target.value)} placeholder="e.g. Grocery" />
          </label>
          <label className={labelClass}>
            SKU <span className="text-muted-foreground font-normal">(optional)</span>
            <input className={inputClass} value={values.sku ?? ""} onChange={(e) => update("sku", e.target.value)} maxLength={64} placeholder="Generated if left blank" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className={labelClass}>
              Unit
              <input className={inputClass} value={values.unit} onChange={(e) => update("unit", e.target.value)} maxLength={32} placeholder="piece" />
            </label>
            <label className={labelClass}>
              Low stock alert
              <input className={inputClass} type="number" min="0" step="1" value={values.lowStockThreshold ?? 0} onChange={(e) => update("lowStockThreshold", Number(e.target.value))} />
            </label>
          </div>
          <label className={`${labelClass} sm:col-span-2`}>
            Description
            <textarea className={`${inputClass} min-h-28 resize-y`} value={values.description ?? ""} onChange={(e) => update("description", e.target.value)} maxLength={2000} placeholder="Add product details, specifications or notes..." />
          </label>
        </div>

      </section>
{/* opacity-50 */}
      <section className="rounded-2xl border border-border bg-card p-5 shadow-card sm:p-6 ">
        <h2 className="text-base font-semibold">Product image (disable)</h2>
        <p className="mt-1 text-sm text-muted-foreground">Choose an image to upload. It will be compressed before being sent to Firebase Storage.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>
            Upload image
            <input disabled={false} className={`${inputClass} file:mr-3 file:rounded-lg file:border-0 file:bg-secondary file:px-3 file:py-2 file:text-xs file:font-semibold file:text-secondary-foreground`} type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const file = e.target.files?.[0] ?? null; update("imageFile", file); setImageName(file?.name ?? ""); }} />
            {imageName && <span className="mt-1 block text-xs text-muted-foreground">Selected: {imageName}</span>}
          </label>
          <label className={labelClass}>
            Or image URL
            <input disabled={false} className={inputClass} type="url" value={values.imageUrl ?? ""} onChange={(e) => update("imageUrl", e.target.value)} placeholder="https://example.com/product.webp" />
          </label>
        </div>
      </section>

      {error && <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">{error}</p>}
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <a href="/products" className="inline-flex items-center justify-center rounded-xl border border-border px-5 py-3 text-sm font-semibold text-foreground transition hover:bg-muted">Cancel</a>
        <button type="submit" disabled={busy} className="inline-flex items-center justify-center rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60">
          {busy ? "Saving product..." : submitLabel}
        </button>
      </div>
    </form>
  );
}
