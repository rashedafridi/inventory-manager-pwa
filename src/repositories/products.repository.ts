import type { Product } from "@/typesAndConst/inventory";;
import type { LocalProduct } from "@/typesAndConst/local-database";
import { dexieDb, openDexieDatabase } from "@/lib/dexie/db";
import type { SyncQueueItem } from "@/typesAndConst/inventory";
import { notifySyncQueueChanged } from "@/lib/sync/events";
import { normalizeBarcode } from "@/services/product-validation";

/** Fields that the local product repository permits callers to edit. */
export type EditableProductFields = Partial<
  Pick<
    Product,
    | "name"
    | "description"
    | "sku"
    | "barcode"
    | "qrCode"
    | "category"
    | "brand"
    | "unit"
    | "imageUrl"
    | "imagePath"
    | "lowStockThreshold"
  >
> & { updatedBy: string };

export interface ProductListOptions {
  limit?: number;
  offset?: number;
  sortBy?: "name" | "createdAt" | "updatedAt";
  sortDirection?: "asc" | "desc";
}

const editableFields = [
  "name", "description", "sku", "barcode", "qrCode", "category", "brand",
  "unit", "imageUrl", "imagePath", "lowStockThreshold", "updatedBy",
] as const;

function normalizeProductBarcode(barcode?: string | null): string | undefined {
  if (!barcode?.trim()) return undefined;
  return encodeURIComponent(normalizeBarcode(barcode));
}

function productQueueItem(product: LocalProduct, operation: "create" | "update" | "delete", operationId: string, baseUpdatedAt?: number): SyncQueueItem {
  const now = Date.now();
  return {
    id: operationId,
    userId: product.updatedBy,
    entityType: "product",
    entityId: product.id,
    operation,
    payload: { product, ...(baseUpdatedAt !== undefined ? { baseUpdatedAt, baseRevision: Math.max(1, (product.revision ?? 1) - 1) } : {}) },
    status: "pending",
    retryCount: 0,
    maxRetries: 8,
    createdAt: now,
    updatedAt: now,
    nextRetryAt: null,
    lastError: null,
    completedAt: null,
    dependsOnOperationIds: [],
    processingStartedAt: null,
  };
}

function validateNewProduct(product: Product): void {
  if (!product || typeof product !== "object") throw new Error("Product data is required.");
  if (!product.id?.trim()) throw new Error("A stable product ID is required.");
  if (!product.name?.trim()) throw new Error("Product name is required.");
  if (!product.sku?.trim()) throw new Error("Product SKU is required.");
  if (!product.unit?.trim()) throw new Error("Product unit is required.");
  if (!product.createdBy?.trim() || !product.updatedBy?.trim()) {
    throw new Error("Product creator and updater IDs are required.");
  }
  if (!Number.isFinite(product.lowStockThreshold) || product.lowStockThreshold < 0) {
    throw new Error("Low-stock threshold must be a finite, non-negative number.");
  }
  if (!Number.isFinite(product.createdAt) || !Number.isFinite(product.updatedAt)) {
    throw new Error("Product creation and update timestamps must be valid numbers.");
  }
}

async function findActiveBarcodeMatch(barcode: string, exceptId?: string): Promise<LocalProduct | undefined> {
  const normalized = normalizeBarcode(barcode);
  if (!normalized) return undefined;

  const indexedKey = normalizeProductBarcode(normalized)!;
  const indexedMatches = await dexieDb.products.where("barcodeKey").equals(indexedKey).toArray();
  const candidates = indexedMatches.length
    ? indexedMatches
    : await dexieDb.products.toArray();

  return candidates.find((product) =>
    product.id !== exceptId &&
    !product.isDeleted &&
    typeof product.barcode === "string" &&
    normalizeBarcode(product.barcode) === normalized
  );
}

/** Creates a product in IndexedDB. This operation never contacts the network. */
export async function createProduct(product: Product): Promise<LocalProduct> {
  validateNewProduct(product);
  await openDexieDatabase();

  return dexieDb.transaction("rw", dexieDb.products, dexieDb.syncQueue, async () => {
    if (await dexieDb.products.get(product.id)) {
      throw new Error(`A product with ID "${product.id}" already exists.`);
    }

    if (product.barcode?.trim() && await findActiveBarcodeMatch(product.barcode)) {
      throw new Error("A product with this barcode already exists.");
    }

    const localProduct: LocalProduct = {
      ...product,
      isDeleted: (product?.isDeleted == true) ? 1 : 0,
      name: product.name.trim(),
      sku: product.sku.trim(),
      barcode: product.barcode?.trim() || "",
      barcodeKey: normalizeProductBarcode(product.barcode) ?? null,
      nameLowercase: product.name.trim().toLocaleLowerCase(),
      cachedAt: Date.now(),
      revision: product.revision ?? 1,
      totalStock: product.totalStock ?? 0,
    };

    await dexieDb.products.add(localProduct);
    await dexieDb.syncQueue.add(productQueueItem(localProduct, "create", `product:${product.id}:`));
    notifySyncQueueChanged();
    return localProduct;
  });
}

/** Returns an active product by ID, or null when missing or soft-deleted. */
export async function getProductById(productId: string): Promise<LocalProduct | null> {
  await openDexieDatabase();
  const product = await dexieDb.products.get(productId);
  return product && !product.isDeleted ? product : null;
}

/** Returns an active product by normalized barcode, or null when not found. */
export async function getProductByBarcode(barcode: string): Promise<LocalProduct | null> {
  if (!barcode.trim()) return null;
  await openDexieDatabase();
  const match = await findActiveBarcodeMatch(barcode);
  return match ?? null;
}

/** Lists active products with optional ordering and offset/limit pagination. */
export async function getAllProducts(options: ProductListOptions = {}): Promise<LocalProduct[]> {
  await openDexieDatabase();
  console.log("dexi db open");
  const { limit: pageSize, offset = 0, sortBy = "name", sortDirection = "asc" } = options;
  if (!Number.isInteger(offset) || offset < 0) throw new Error("Product offset must be a non-negative integer.");
  if (pageSize !== undefined && (!Number.isInteger(pageSize) || pageSize < 0)) {
    throw new Error("Product limit must be a non-negative integer.");
  }

  // Legacy records may omit isDeleted, so include them in the active set.
  const products = await dexieDb.products.where("isDeleted").equals(0).toArray();
  const sortKey = sortBy === "name" ? "nameLowercase" : sortBy;
  products.sort((a, b) => {
    const left = sortKey === "nameLowercase" ? (a.nameLowercase ?? a.name.toLocaleLowerCase()) : a[sortKey];
    const right = sortKey === "nameLowercase" ? (b.nameLowercase ?? b.name.toLocaleLowerCase()) : b[sortKey];
    const comparison = typeof left === "string" && typeof right === "string"
      ? left.localeCompare(right)
      : Number(left) - Number(right);
    return sortDirection === "desc" ? -comparison : comparison;
  });
  console.log('products :>> ', products);
  const page = products.slice(offset, pageSize === undefined ? undefined : offset + pageSize);
  return page;
}

/** Searches product name, brand, or barcode and removes duplicate matches. */
export async function searchProducts(searchText: string, pageSize = 50): Promise<LocalProduct[]> {
  await openDexieDatabase();
  if (!Number.isInteger(pageSize) || pageSize < 0) throw new Error("Search limit must be a non-negative integer.");
  const query = searchText.trim();
  if (!query) return getAllProducts({ limit: pageSize });

  const normalizedText = query.toLocaleLowerCase();
  const barcodeKey = normalizeProductBarcode(query);
  const [nameMatches, allProducts, barcodeMatches] = await Promise.all([
    dexieDb.products.where("nameLowercase").startsWith(normalizedText).toArray(),
    dexieDb.products.toArray(),
    barcodeKey ? dexieDb.products.where("barcodeKey").equals(barcodeKey).toArray() : Promise.resolve([]),
  ]);

  const brandMatches = allProducts.filter((product) => product.brand?.toLocaleLowerCase().includes(normalizedText));
  const matches = new Map<string, LocalProduct>();
  for (const product of [...nameMatches, ...brandMatches, ...barcodeMatches]) {
    if (!product.isDeleted) matches.set(product.id, product);
  }
  return [...matches.values()]
    .sort((a, b) => (a.nameLowercase ?? a.name.toLocaleLowerCase()).localeCompare(b.nameLowercase ?? b.name.toLocaleLowerCase()))
    .slice(0, pageSize);
}

/** Updates only explicitly editable fields; identity, audit creation, and deletion fields are protected. */
export async function updateProduct(productId: string, changes: EditableProductFields): Promise<LocalProduct> {
  if (!productId.trim()) throw new Error("Product ID is required.");
  if (!changes.updatedBy?.trim()) throw new Error("An updater ID is required.");
  await openDexieDatabase();

  return dexieDb.transaction("rw", dexieDb.products, dexieDb.syncQueue, async () => {
    const current = await dexieDb.products.get(productId);
    if (!current || current.isDeleted) throw new Error("Product not found or has been deleted.");

    const safeChanges: Partial<LocalProduct> = {};
    for (const field of editableFields) {
      if (field in changes) Object.assign(safeChanges, { [field]: changes[field] });
    }

    if (typeof safeChanges.name === "string") {
      if (!safeChanges.name.trim()) throw new Error("Product name is required.");
      safeChanges.name = safeChanges.name.trim();
      safeChanges.nameLowercase = safeChanges.name.toLocaleLowerCase();
    }
    if (typeof safeChanges.sku === "string" && !safeChanges.sku.trim()) {
      throw new Error("Product SKU is required.");
    }
    if (typeof safeChanges.unit === "string" && !safeChanges.unit.trim()) {
      throw new Error("Product unit is required.");
    }
    if (safeChanges.lowStockThreshold !== undefined &&
      (!Number.isFinite(safeChanges.lowStockThreshold) || safeChanges.lowStockThreshold < 0)) {
      throw new Error("Low-stock threshold must be a finite, non-negative number.");
    }
    if (safeChanges.barcode !== undefined) {
      if (safeChanges.barcode?.trim() && await findActiveBarcodeMatch(safeChanges.barcode, productId)) {
        throw new Error("A product with this barcode already exists.");
      }
      safeChanges.barcode = safeChanges.barcode?.trim() || "";
      safeChanges.barcodeKey = normalizeProductBarcode(safeChanges.barcode) ?? null;
    }

    const updated: LocalProduct = {
      ...current,
      ...safeChanges,
      id: current.id,
      createdAt: current.createdAt,
      createdBy: current.createdBy,
      isDeleted: current.isDeleted,
      updatedAt: Math.max(Date.now(), current.updatedAt + 1),
      revision: (current.revision ?? 1) + 1,
      cachedAt: Date.now(),
    };
    await dexieDb.products.put(updated);
    const operationId = `product:${productId}:update:${updated.updatedAt}:${globalThis.crypto.randomUUID()}`;
    await dexieDb.syncQueue.add(productQueueItem(updated, "update", operationId, current.updatedAt));
    notifySyncQueueChanged();
    return updated;
  });
}

/** Soft-deletes a product while retaining its historical fields and stable ID. */
export async function softDeleteProduct(productId: string, deletedBy: string): Promise<void> {
  if (!productId.trim()) throw new Error("Product ID is required.");
  if (!deletedBy.trim()) throw new Error("A deleting user ID is required.");
  await openDexieDatabase();

  await dexieDb.transaction("rw", dexieDb.products, dexieDb.syncQueue, async () => {
    const product = await dexieDb.products.get(productId);
    if (!product || product.isDeleted) throw new Error("Product not found or has already been deleted.");
    const updated: LocalProduct = {
      ...product,
      isDeleted: 1, //true,
      deletedAt: Date.now(),
      deletedBy,
      updatedBy: deletedBy,
      updatedAt: Math.max(Date.now(), product.updatedAt + 1),
      revision: (product.revision ?? 1) + 1,
      cachedAt: Date.now(),
    };
    await dexieDb.products.put(updated);
    await dexieDb.syncQueue.add(productQueueItem(updated, "delete", `product:${productId}:delete:${updated.updatedAt}:${globalThis.crypto.randomUUID()}`, product.updatedAt));
    // notifySyncQueueChanged();
  });
}

/** Counts products that have not been soft-deleted. */
export async function getProductCount(): Promise<number> {
  await openDexieDatabase();
  const products = await dexieDb.products.toArray();
  return products.filter((product) => !product.isDeleted).length;
}
