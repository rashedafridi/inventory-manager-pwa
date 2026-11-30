import type { ISODate } from "@/types/inventory";

export function getLocalISODate(date = new Date()): ISODate {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function assertPositiveQuantity(quantity: number): void {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error("Quantity must be a number greater than zero.");
  }
  if (!Number.isInteger(quantity)) {
    throw new Error("Quantity must be a whole number.");
  }
}

export function isValidISODate(value: string): value is ISODate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function assertValidExpiryDate(value: string, today = getLocalISODate()): void {
  if (!isValidISODate(value)) throw new Error("Enter a valid expiry date.");
  if (value < today) throw new Error("Expiry date cannot be in the past.");
}

export function assertRequiredText(value: string, label: string): void {
  if (!value.trim()) throw new Error(`${label} is required.`);
}
