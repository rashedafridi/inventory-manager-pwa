import type {
  User,
  Product,
  StockBatch,
  StockTransaction,
  Notification,
  SyncQueueItem,
} from "./inventory";

import type { Timestamp } from "firebase/firestore";

export const COLLECTIONS = {
  users: "users",
  products: "products",
  productBarcodes: "productBarcodes",
  stockBatches: "stockBatches",
  STOCK_TRANSACTIONS: "stockTransactions",
  NOTIFICATIONS: "notifications",
  NOTIFICATION_DELIVERIES: "notificationDeliveries",
  syncOperations : "syncOperations",
  stockTransactions : "stockTransactions",
  stockOperations : "stockOperations",
} as const;

/**
 * Firestore Timestamp representation.
 *
 * Actual Firebase Timestamp objects expose seconds
 * and nanoseconds. This structural type avoids an
 * SDK dependency in shared model definitions.
 */

export interface FirestoreTimestampLike {
  seconds: number;
  nanoseconds: number;
}

/**
 * Firestore collection names.
 */
export const FIRESTORE_COLLECTIONS = {
  USERS: "users",
  PRODUCTS: "products",
  PRODUCT_BARCODES: "productBarcodes",
  STOCK_BATCHES: "stockBatches",
  STOCK_TRANSACTIONS: "stockTransactions",
  NOTIFICATIONS: "notifications",
  NOTIFICATION_DELIVERIES: "notificationDeliveries",
} as const;

export type FirestoreCollectionName =
  (typeof FIRESTORE_COLLECTIONS)[keyof typeof FIRESTORE_COLLECTIONS];

/**
 * User document.
 */
export type FirestoreUserDocument = Omit<
  User,
  "createdAt" | "updatedAt" | "lastLoginAt"
> & {
  createdAt: Timestamp;
  updatedAt: Timestamp;
  lastLoginAt?: Timestamp | null;
};

/**
 * Product document.
 *
 * totalStock is a denormalized aggregate of batch
 * quantities and must be maintained atomically.
 */
export type FirestoreProductDocument = Omit<
  Product,
  "createdAt" | "updatedAt" | "deletedAt"
> & {
  totalStock: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  deletedAt?: Timestamp | null;
};

/**
 * Stock batch document.
 */
export type FirestoreStockBatchDocument = Omit<
  StockBatch,
  "createdAt" | "updatedAt"
> & {
  createdAt: Timestamp;
  updatedAt: Timestamp;
};

/**
 * Immutable stock transaction document.
 */
export type FirestoreStockTransactionDocument = Omit<
  StockTransaction,
  "createdAt"
> & {
  createdAt: Timestamp;
};

/**
 * Notification document.
 */
export type FirestoreNotificationDocument = Omit<
  Notification,
  "createdAt" | "readAt"
> & {
  createdAt: Timestamp;
  readAt?: Timestamp | null;
};

/**
 * SyncQueueItem is local Dexie data.
 * It is deliberately not a Firestore collection.
 */
export type LocalSyncQueueItem = SyncQueueItem;

/**
 * Application-level collection document mapping.
 */
export interface FirestoreDocumentMap {
  users: FirestoreUserDocument;
  products: FirestoreProductDocument;
  stockBatches: FirestoreStockBatchDocument;
  stockTransactions: FirestoreStockTransactionDocument;
  notifications: FirestoreNotificationDocument;
  productBarcodes: { barcode: string; productId: string; createdBy: string; createdAt: Timestamp };
}