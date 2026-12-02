/**
 * Shared inventory application data models.
 *
 * These models are independent of Firebase and Dexie.
 * All timestamps use Unix milliseconds (UTC).
 */

// =====================================================
// Common types
// =====================================================

export type DocumentId = string;

/**
 * Unix timestamp in milliseconds.
 * Example: Date.now()
 */
export type Timestamp = number;

/**
 * Date-only value in ISO format.
 * Example: "2027-05-31"
 */
export type ISODate = `${number}-${number}-${number}`;;

// =====================================================
// User
// =====================================================

export enum UserRole {
  admin = "admin",
  Basic = "basic",
}

export interface User {
  id: DocumentId;
  email: string;
  displayName: string;
  role: UserRole;

  isActive: boolean;

  createdAt: Timestamp;
  updatedAt: Timestamp;

  lastLoginAt?: Timestamp | null;
  notificationPreferences?: NotificationPreferences;
}

// =====================================================
// Product
// =====================================================

export interface Product {
  id: DocumentId;

  name: string;
  description?: string;
  nameLowercase?: string;

  sku: string;
  barcode?: string;
  barcodeKey?: string | null;
  qrCode?: string;

  category?: string;
  brand?: string;
  unit: string;

  imageUrl?: string | null;
  imagePath?: string | null;

  /**
   * Minimum desired stock quantity.
   */
  lowStockThreshold: number;

  /** Server/local aggregate derived from stock batches; never directly edited as metadata. */
  totalStock?: number;
  stockUpdatedAt?: Timestamp;

  /**
   * Audit information.
   */
  createdBy: DocumentId;
  updatedBy: DocumentId;

  createdAt: Timestamp;
  updatedAt: Timestamp;

  /** Monotonic server-checked metadata revision for optimistic concurrency. */
  revision?: number;

  /**
   * Soft deletion.
   */
  isDeleted: 0 | 1;
  deletedAt?: Timestamp | null;
  deletedBy?: DocumentId | null;
}

// =====================================================
// Stock Batch
// =====================================================

export interface StockBatch {
  id: DocumentId;

  productId: DocumentId;

  batchNumber: string;

  /**
   * Current available quantity in this batch.
   */
  quantity: number;

  /**
   * Batch expiry date.
   * Null means no expiry date is specified.
   */
  expiryDate?: ISODate | null;

  manufacturingDate?: ISODate | null;

  purchasePrice?: number;
  sellingPrice?: number;

  supplierId?: DocumentId | null;

  createdAt: Timestamp;
  updatedAt: Timestamp;

  createdBy: DocumentId;
  updatedBy: DocumentId;
}

// =====================================================
// Stock Transactions
// =====================================================

export const enum StockTransactionType  {
  stock_in = "stock_in",
  stock_out = "stock_out",
  adjustment = "adjustment",
  damaged = "damaged",
  expired = "expired",
};


export interface StockTransaction {
  /**
   * Stable ID generated once and reused during synchronization.
   */
  id: DocumentId;

  productId: DocumentId;
  batchId: DocumentId;

  type: StockTransactionType;

  /**
   * Quantity involved in the transaction.
   * Always a positive number.
   */
  quantity: number;

  /**
   * Signed change in stock.
   * Positive = stock increase.
   * Negative = stock decrease.
   */
  quantityChange: number;

  /**
   * Optional explanation or reference.
   */
  reason?: string;
  referenceId?: string;

  performedBy: DocumentId;

  /**
   * Immutable transaction creation timestamp.
   */
  createdAt: Timestamp;
}

// =====================================================
// Notifications
// =====================================================

export const enum NotificationType {
  low_stock = "low_stock",
  expiry_warning = "expiry_warning",
  expired = "expired",
  stock_update = "stock_update",
  system = "system",
}

export const enum NotificationStatus {
  unread = "unread",
  read = "read",
}

export interface NotificationPreferences {
  pushEnabled: boolean;
  emailEnabled: boolean;
  expiryReminderDays: number[];
}

export interface DeviceRegistration {
  id: string;
  token: string;
  platform: "web";
  createdAt: Timestamp;
  updatedAt: Timestamp;
  lastSeenAt: Timestamp;
  active: boolean;
}

export interface Notification {
  id: DocumentId;

  userId: DocumentId;

  type: NotificationType;

  title: string;
  message: string;

  status: NotificationStatus;

  /**
   * Optional related document.
   */
  relatedProductId?: DocumentId;
  relatedBatchId?: DocumentId;
  expiryDate?: ISODate;
  daysRemaining?: number;
  destinationUrl?: string;

  createdAt: Timestamp;
  readAt?: Timestamp | null;
}

// =====================================================
// Synchronization Queue
// =====================================================

export const enum SyncEntityType {
  product = "product",
  stock_batch = "stock_batch",
  stock_transaction = "stock_transaction",
  notification = "notification",
}

export const enum SyncOperationType {
  create = "create",
  update = "update",
  delete = "delete",
}

export const enum SyncStatus {
  pending = "pending",
  processing = "processing",
  failed = "failed",
  synced = "synced",
  waiting = "waiting",
  completed = "completed",
}

export const enum SyncFailureKind {
  temporary = "temporary",
  authentication = "authentication",
  permission = "permission",
  validation = "validation",
  conflict = "conflict",
  unknown = "unknown",
}

export interface SyncQueueItem {
  /**
   * Stable operation ID.
   * Must not change when retrying.
   */
  id: DocumentId;

  userId: DocumentId;

  entityType: SyncEntityType;

  entityId: DocumentId;

  operation: SyncOperationType;

  /**
   * Serialized operation data.
   */
  payload: Record<string, unknown>;

  status: SyncStatus;

  retryCount: number;
  maxRetries: number;

  createdAt: Timestamp;
  updatedAt: Timestamp;

  nextRetryAt?: Timestamp | null;

  lastError?: string | null;

  completedAt?: Timestamp | null;

  /** Explicit queue operation dependencies; all must be remotely confirmed first. */
  dependsOnOperationIds?: DocumentId[];

  /** Timestamp when processing began, used to recover work after a crash. */
  processingStartedAt?: Timestamp | null;

  /** Remote record identifier returned only after confirmed synchronization. */
  remoteId?: DocumentId | null;

  /** Cross-tab claim ownership and expiry. */
  leaseId?: string | null;
  leaseExpiresAt?: Timestamp | null;

  /** Retry classification used to distinguish recoverable and permanent failures. */
  failureKind?: SyncFailureKind | null;
  errorCode?: string | null;
}
export const enum ConflictKind {
  product_version = "product_version",
  stock_rejected = "stock_rejected",
  permission = "permission",
  validation = "validation",
  unknown = "unknown",
  // legacy_opening_balance = "legacy_opening_balance",
  // legacy_product_pending = "legacy_product_pending",
}
export const enum ConflictKindStatus {
  unresolved = "unresolved",
  resolved = "resolved",
}
export interface SyncConflict {
  id: DocumentId;
  userId: DocumentId;
  operationId: DocumentId;
  entityType: SyncEntityType;
  entityId: DocumentId;
  kind: ConflictKind;

  message: string;
  localData: Record<string, unknown>;
  remoteData?: Record<string, unknown> | null;
  status: ConflictKindStatus;
  createdAt: Timestamp;
  resolvedAt?: Timestamp | null;
}

export interface SyncMetadata {
  key: string;
  value: unknown;
  updatedAt: Timestamp;
}
