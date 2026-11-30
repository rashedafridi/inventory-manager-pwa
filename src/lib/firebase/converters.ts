import {
  Timestamp,
  type DocumentData,
} from "firebase/firestore";

export function toFirestoreTimestamp(value: number): Timestamp {
  return Timestamp.fromMillis(value);
}

export function fromFirestoreTimestamp(value: Timestamp): number {
  return value.toMillis();
}

export function toFirestoreDate(value: Date): Timestamp {
  return Timestamp.fromDate(value);
}

export function assertDocumentData(
  value: unknown
): asserts value is DocumentData {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a Firestore document object.");
  }
}