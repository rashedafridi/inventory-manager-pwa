import type {
  DocumentId,
  NotificationType,
  Product,
  Timestamp,
} from "./inventory";

/** Product fields maintained only to support efficient local lookup and cache freshness. */
export interface LocalProduct extends Product {
  nameLowercase?: string;
  cachedAt?: Timestamp;
  /** Quantity retained from the pre-batch legacy product schema for review. */
  // legacyQuantity?: number;
  // legacyExpiryDate?: string;
  // legacyManufactureDate?: string;
  // legacyPrice?: number;
  // legacyBuyingPrice?: number;
  // isDeleted: number;
}

/**
 * Local-only record of a notification delivery attempt.
 * This is operational metadata and is not a Firestore document model.
 */
export const enum NotificationDeliveryChannel {
  in_app = "in_app",
  push = "push",
  email = "email",
}

export const enum NotificationDeliveryStatus {
  pending = "pending",
  processing = "processing",
  sent = "sent",
  failed = "failed",
}

export interface NotificationLog {
  id: DocumentId;
  userId: DocumentId;
  notificationId?: DocumentId;
  type: NotificationType;
  channel: NotificationDeliveryChannel;
  status: NotificationDeliveryStatus;
  createdAt: Timestamp;
  deliveredAt?: Timestamp | null;
  error?: string | null;
}
