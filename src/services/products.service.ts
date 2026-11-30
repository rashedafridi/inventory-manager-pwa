import { getAllProducts, getProductById as getLocalProductById, searchProducts as searchLocalProducts, createProduct as createLocalProduct, updateProduct as updateLocalProduct, softDeleteProduct as softDeleteLocalProduct } from "@/repositories/products.repository";
import type { Product } from "@/typesAndConst/inventory";
import { assertValidProductInput, type ProductFormInput } from "@/services/product-validation";
import { deleteProductImage, uploadProductImage } from "@/services/product-images.service";
import { pullRemoteChanges } from "@/lib/sync/firestore-pull";

export interface SaveProductInput extends ProductFormInput {
  userId: string;
  imageFile?: File | null;
}

function createId(): string {
  if (!globalThis.crypto?.randomUUID) throw new Error("A secure ID generator is unavailable.");
  return globalThis.crypto.randomUUID();
}

export async function createProduct(input: SaveProductInput): Promise<string> {
  assertValidProductInput(input);
  if (!input.userId.trim()) throw new Error("You must be signed in to create a product.");

  const productId = createId();
  if (input.imageFile && typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("Product image upload requires an internet connection. Reconnect before saving this image; no product was created.");
  }
  let uploadedImagePath: string | null = null;
  let imageUrl = input.imageUrl?.trim() || null;
  try {
    // Product metadata is saved locally first. Image files are uploaded before
    // product creation and require connectivity; metadata-only creation is offline-capable.
    if (input.imageFile && typeof navigator !== "undefined" && navigator.onLine) {
      const uploaded = await uploadProductImage(input.userId, productId, input.imageFile);
      uploadedImagePath = uploaded.path;
      imageUrl = uploaded.url;
    }
    const now = Date.now();
    const name = input.name.trim();
    const barcode = input.barcode?.trim() || "";
    const product: Product = {
      id: productId,
      name,
      description: input.description?.trim() || "",
      sku: input.sku?.trim() || `PRD-${productId.slice(0, 8).toUpperCase()}`,
      barcode,
      barcodeKey: barcode ? encodeURIComponent(barcode.replace(/\s+/g, "").toUpperCase()) : null,
      category: input.category?.trim() || "",
      brand: input.brand?.trim() || "",
      unit: input.unit?.trim() || "piece",
      imageUrl,
      imagePath: uploadedImagePath,
      lowStockThreshold: input.lowStockThreshold ?? 0,
      createdBy: input.userId,
      updatedBy: input.userId,
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
    };
    await createLocalProduct(product);
    return productId;
  } catch (error) {
    if (uploadedImagePath) {
      try { await deleteProductImage(uploadedImagePath); } catch { /* Preserve the original error. */ }
    }
    throw error;
  }
}

export async function updateProduct(productId: string, input: SaveProductInput): Promise<void> {
  assertValidProductInput(input);
  if (!input.userId.trim()) throw new Error("You must be signed in to update a product.");
  const current = await getLocalProductById(productId);
  if (!current) throw new Error("Product not found in the local database.");
  if (input.imageFile && typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("Product image upload requires an internet connection. Reconnect before saving this image; no product changes were made.");
  }

  let uploadedImagePath: string | null = null;
  let imageUrl = input.imageUrl?.trim() || current.imageUrl || null;
  try {
    if (input.imageFile && typeof navigator !== "undefined" && navigator.onLine) {
      const uploaded = await uploadProductImage(input.userId, productId, input.imageFile);
      uploadedImagePath = uploaded.path;
      imageUrl = uploaded.url;
    }
    const oldImagePath = current.imagePath ?? null;
    const requestedImageUrl = input.imageUrl === undefined ? current.imageUrl ?? null : input.imageUrl.trim() || null;
    const nextImagePath = uploadedImagePath ?? (requestedImageUrl === current.imageUrl ? oldImagePath : null);
    await updateLocalProduct(productId, {
      name: input.name.trim(),
      description: input.description?.trim() || "",
      sku: input.sku?.trim() || current.sku,
      barcode: input.barcode?.trim() || "",
      category: input.category?.trim() || "",
      brand: input.brand?.trim() || "",
      unit: input.unit?.trim() || "piece",
      imageUrl,
      imagePath: nextImagePath,
      lowStockThreshold: input.lowStockThreshold ?? 0,
      updatedBy: input.userId,
    });
    if (oldImagePath && oldImagePath !== nextImagePath && typeof navigator !== "undefined" && navigator.onLine) {
      try { await deleteProductImage(oldImagePath); } catch { /* Image cleanup can be retried independently. */ }
    }
  } catch (error) {
    if (uploadedImagePath) {
      try { await deleteProductImage(uploadedImagePath); } catch { /* Preserve the original error. */ }
    }
    throw error;
  }
}

export async function deleteProduct(productId: string, userId: string): Promise<void> {
  if (!userId.trim()) throw new Error("You must be signed in to delete a product.");
  await softDeleteLocalProduct(productId, userId);
}

async function ensureInitialProductCache(): Promise<void> {
  console.log("-------------");
  const local = await getAllProducts({ limit: 1 });
  console.log('local :>> ', local);
  if (local.length === 0 && typeof navigator !== "undefined" && navigator.onLine) {
    await pullRemoteChanges();
  }
}

export async function getProducts(pageSize = 50) {
  await ensureInitialProductCache();
  return getAllProducts({ limit: pageSize });
  return []
}

export async function searchProducts(searchText: string, pageSize = 50) {
  await ensureInitialProductCache();
  return searchLocalProducts(searchText, pageSize);
}

export async function getProductById(productId: string) {
  console.log('productId :>> ', productId);
  const local = await getLocalProductById(productId);
  if (local || typeof navigator === "undefined" || !navigator.onLine) return local;
  await pullRemoteChanges();
  return getLocalProductById(productId);
}
