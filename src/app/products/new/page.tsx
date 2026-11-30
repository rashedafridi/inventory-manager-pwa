"use client";

import { useRouter } from "next/navigation";
import ProductForm, {
  type ProductFormValues,
} from "@/components/products/ProductForm";
import { createProduct } from "@/services/products.service";
import { useAuth } from "@/contexts/AuthContext";

export default function NewProductPage() {
  const router = useRouter();
  const { user, profile } = useAuth();

  async function handleCreate(values: ProductFormValues) {
    console.log('user, profile :>> ', user, profile);
    if (!user || !profile?.isActive)
      throw new Error("Your account is not permitted to create products.");
    const productId = await createProduct({ ...values, userId: user.uid });
    router.push(`/products/view/?id=${productId}`);
  }

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6">
      <div className="mb-7">
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-primary">
          Catalogue
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">
          Add a product
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Create a product record for your inventory.
        </p>
      </div>
      <ProductForm submitLabel="Create product" onSubmit={handleCreate} />
    </main>
  );
}
