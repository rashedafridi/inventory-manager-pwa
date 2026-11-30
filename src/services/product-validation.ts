export interface ProductFormInput {
  name: string;
  brand?: string;
  barcode?: string;
  category?: string;
  description?: string;
  imageUrl?: string;
  sku?: string;
  unit?: string;
  lowStockThreshold?: number;
}

export type ProductValidationErrors = Partial<
  Record<"name" | "brand" | "category" | "description" | "barcode" | "imageUrl" | "sku" | "unit" | "lowStockThreshold", string>
>;

export function normalizeBarcode(value: string): string {
  return value.trim().replace(/\s+/g, "").toUpperCase();
}

export function validateProductInput(
  input: ProductFormInput
): ProductValidationErrors {
  const errors: ProductValidationErrors = {};

  if (!input.name.trim()) errors.name = "Product name is required.";
  if (input.name.trim().length > 120) {
    errors.name = "Product name must be 120 characters or fewer.";
  }

  if (input.barcode && normalizeBarcode(input.barcode).length > 228) {
    errors.barcode = "Barcode must be 228 characters or fewer.";
  }

  if (input.imageUrl?.trim()) {
    try {
      const url = new URL(input.imageUrl.trim());
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        errors.imageUrl = "Image URL must use HTTP or HTTPS.";
      }
    } catch {
      errors.imageUrl = "Enter a valid image URL.";
    }
  }

  if (input.brand && input.brand.trim().length > 80) {
    errors.brand = "Brand must be 80 characters or fewer.";
  }
  if (input.category && input.category.trim().length > 80) {
    errors.category = "Category must be 80 characters or fewer.";
  }
  if (input.description && input.description.length > 2000) {
    errors.description = "Description must be 2,000 characters or fewer.";
  }
  if (input.sku && input.sku.trim().length > 64) {
    errors.sku = "SKU must be 64 characters or fewer.";
  }
  if (input.unit && input.unit.trim().length > 32) {
    errors.unit = "Unit must be 32 characters or fewer.";
  }
  if (
    input.lowStockThreshold !== undefined &&
    (!Number.isFinite(input.lowStockThreshold) || input.lowStockThreshold < 0)
  ) {
    errors.lowStockThreshold = "Low-stock threshold must be zero or greater.";
  }

  return errors;
}

export function assertValidProductInput(input: ProductFormInput): void {
  const errors = validateProductInput(input);
  const firstError = Object.values(errors)[0];
  if (firstError) throw new Error(firstError);
}
