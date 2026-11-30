"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { deleteProduct, getProductById } from "@/services/products.service";
import type { DocumentData } from "firebase/firestore";

type ProductDetails = DocumentData & { id: string; name: string; description?: string; brand?: string; barcode?: string; category?: string; sku?: string; unit?: string; imageUrl?: string | null; totalStock?: number; lowStockThreshold?: number };

export default function ProductDetailsPage() {
  // const params = useParams<{ productId: string }>();
  const searchParams = useSearchParams();
  const productId = searchParams.get("id");
  const router = useRouter();
  const { user, isAdmin } = useAuth();
  const [product, setProduct] = useState<ProductDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let active = true;
    getProductById(productId).then((result) => {
      if (active) setProduct(result as ProductDetails | null);
    }).catch((loadError: unknown) => {
      if (active) setError(loadError instanceof Error ? loadError.message : "Unable to load product.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [productId]);

  async function handleDelete() {
    if (!user || !product || !isAdmin) return;
    // if (!window.confirm(`Move “${product.name}” to deleted products?`)) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteProduct(product.id, user.uid);
    } catch (deleteError) {
      console.error("deleteError", deleteError);
      setError(deleteError instanceof Error ? deleteError.message : "Unable to delete product.");
      setDeleting(false);
    }finally{
      setDeleting(false);
      router.replace("/products");
    }
  }

  if (loading) return <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-12 text-sm text-muted-foreground">Loading product...</main>;
  if (error && !product) return <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-12"><p role="alert" className="text-sm text-danger">{error}</p><Link href="/products" className="mt-4 inline-block text-sm font-semibold text-primary">Back to products</Link></main>;
  if (!product) return <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-12"><h1 className="text-xl font-semibold">Product not found</h1><Link href="/products" className="mt-4 inline-block text-sm font-semibold text-primary">Back to products</Link></main>;

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
      <Link href="/products" className="text-sm font-semibold text-muted-foreground hover:text-primary">← All products</Link>
      <div className="mt-5 flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div><p className="text-sm font-semibold uppercase tracking-[0.16em] text-primary">Product details</p><h1 className="mt-2 text-3xl font-bold tracking-tight">{product.name}</h1><p className="mt-1 text-sm text-muted-foreground">{product.brand || "No brand"} {product.category ? `· ${product.category}` : ""}</p></div>
        {isAdmin && <div className="flex gap-2"><Link href={`/products/edit/?id=${product.id}`} className="rounded-xl border border-border px-4 py-2.5 text-sm font-semibold hover:bg-muted">Edit product</Link><button type="button" onClick={handleDelete} disabled={deleting} className="rounded-xl border border-danger/30 px-4 py-2.5 text-sm font-semibold text-danger hover:bg-danger/10 disabled:opacity-50">{deleting ? "Deleting..." : "Delete"}</button></div>}
      </div>
      {error && <p role="alert" className="mt-4 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">{error}</p>}
      <section className="mt-7 grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">{product.imageUrl ? <img src={String(product.imageUrl)} alt={product.name} className="aspect-square w-full object-cover" /> : <div className="flex aspect-square items-center justify-center bg-muted text-6xl text-muted-foreground">▦</div>}</div>
        <div className="rounded-2xl border border-border bg-card p-5 shadow-card sm:p-6"><h2 className="font-semibold">Overview</h2><dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 text-sm"><div><dt className="text-muted-foreground">SKU</dt><dd className="mt-1 font-medium">{product.sku || "—"}</dd></div><div><dt className="text-muted-foreground">Barcode</dt><dd className="mt-1 break-all font-medium">{product.barcode || "—"}</dd></div><div><dt className="text-muted-foreground">Category</dt><dd className="mt-1 font-medium">{product.category || "—"}</dd></div><div><dt className="text-muted-foreground">Unit</dt><dd className="mt-1 font-medium">{product.unit || "piece"}</dd></div><div><dt className="text-muted-foreground">Current stock</dt><dd className="mt-1 text-xl font-bold tabular-nums">{Number(product.totalStock ?? 0)}</dd></div><div><dt className="text-muted-foreground">Low-stock threshold</dt><dd className="mt-1 font-medium">{Number(product.lowStockThreshold ?? 0)}</dd></div></dl><div className="mt-6 border-t border-border pt-5"><h3 className="text-sm font-semibold">Description</h3><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{product.description || "No description has been added."}</p></div></div>
      </section>
    </main>
  );
}
