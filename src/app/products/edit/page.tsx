"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import ProductForm, { type ProductFormValues } from "@/components/products/ProductForm";
import { useAuth } from "@/contexts/AuthContext";
import { getProductById } from "@/services/products.service";
import { updateProduct } from "@/services/products.service";
import type { DocumentData } from "firebase/firestore";

export default function EditProductPage() {
    //   const params = useParams<{ productId: string }>();
    const searchParams = useSearchParams();
    const productId: string | null = searchParams.get("id");
    // console.log('productId :>> ', productId);
    const router = useRouter();
    const { user, isAdmin } = useAuth();
    const [product, setProduct] = useState<(DocumentData & { id: string }) | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;

        getProductById(productId ?? "").then((result) => { if (active) setProduct(result); })
            .catch((loadError: unknown) => { if (active) setError(loadError instanceof Error ? loadError.message : "Unable to load product."); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [productId]);

    async function handleUpdate(values: ProductFormValues) {
        if (!user || !isAdmin) throw new Error("Only administrators can edit products.");
        await updateProduct(productId ?? "", { ...values, userId: user.uid });
        router.push(`/products/view?id=${productId}`);
    }

    if (!isAdmin) return <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12"><h1 className="text-xl font-semibold">Administrator access required</h1><p className="mt-2 text-sm text-muted-foreground">Basic users can create products but cannot edit existing product information.</p><Link href="/products" className="mt-4 inline-block text-sm font-semibold text-primary">Back to products</Link></main>;
    if (loading) return <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12 text-sm text-muted-foreground">Loading product...</main>;
    if (!product) return <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12"><p role="alert" className="text-sm text-danger">{error || "Product not found."}</p><Link href="/products" className="mt-4 inline-block text-sm font-semibold text-primary">Back to products</Link></main>;
    // console.log('product :>> ', product);
    const initialValues: ProductFormValues = {
        name: String(product.name ?? ""), brand: String(product.brand ?? ""), barcode: String(product.barcode ?? ""),
        category: String(product.category ?? ""), description: String(product.description ?? ""),
        imageUrl: typeof product.imageUrl === "string" ? product.imageUrl : "", sku: String(product.sku ?? ""),
        unit: String(product.unit ?? ""), lowStockThreshold: Number(product.lowStockThreshold ?? 0),
    };

    return (
        <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6">
            <div className="mb-7">
                <p className="text-sm font-semibold uppercase tracking-[0.16em] text-primary">Catalogue</p>
                <h1 className="mt-2 text-3xl font-bold tracking-tight">Edit product</h1>
                <p className="mt-1 text-sm text-muted-foreground">Update product information. Stock quantities are managed separately.</p>
            </div><ProductForm initialValues={initialValues} submitLabel="Save changes" onSubmit={handleUpdate} />
        </main>);
}
