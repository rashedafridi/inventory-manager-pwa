import { getAllProducts } from "@/repositories/products.repository";
import type { Product } from "@/typesAndConst/inventory";
import { pullRemoteChanges } from "@/lib/sync/firestore-pull";


/** Stock workflows read the canonical local product store */
export async function getStockProductOptions(): Promise<Product[]> {
  
  let products = await getAllProducts({ limit: 500 });
  if (products.length === 0 && typeof navigator !== "undefined" && navigator.onLine) {
    await pullRemoteChanges();
    products = await getAllProducts({ limit: 500 });
  }

  const productsOut = products.filter((product:Product) => !product.isDeleted).map((product:Product) => ({
    id: product.id,
    name: product.name,
    nameLowercase: product.name.toLocaleLowerCase(),
    sku: product.sku,
    barcode: product.barcode ?? "",
    brand: product.brand ?? "",
    category: product.category ?? "",
    unit: product.unit,
    lowStockThreshold: product.lowStockThreshold,
    isDeleted: product.isDeleted,
    // cachedAt: Date.now(),
    createdAt: product.createdAt,
    updatedAt:product.updatedAt,
    createdBy:product.createdBy,
    updatedBy:product.updatedBy,
  }));
  return productsOut;
}
