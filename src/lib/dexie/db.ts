import Dexie, { type Table } from "dexie";
import type {
  StockBatch,
  StockTransaction,
  SyncQueueItem,
  User,
  SyncConflict,
  SyncMetadata,
} from "@/typesAndConst/inventory";
import type { LocalProduct, NotificationLog } from "@/typesAndConst/local-database";

/** Raised when the browser's IndexedDB database cannot be opened. */
export class DexieDatabaseInitializationError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "DexieDatabaseInitializationError";
    this.cause = cause;
  }
}

/** Raised when an IndexedDB schema upgrade cannot be completed. */
export class DexieDatabaseUpgradeError extends DexieDatabaseInitializationError {
  constructor(cause?: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause ?? "Unknown error");
    super(
      `Unable to upgrade StockManagementDB. Existing local records were not intentionally deleted. ${reason}`,
      cause,
    );
    this.name = "DexieDatabaseUpgradeError";
  }
}

/** IndexedDB schema used by the offline application. */
export class StockManagementDatabase extends Dexie {
  products!: Table<LocalProduct, string>;
  stockBatches!: Table<StockBatch, string>;
  stockTransactions!: Table<StockTransaction, string>;
  syncQueue!: Table<SyncQueueItem, string>;
  users!: Table<User, string>;
  notificationLogs!: Table<NotificationLog, string>;
  syncConflicts!: Table<SyncConflict, string>;
  syncMetadata!: Table<SyncMetadata, string>;

  constructor() {
    super("StockManagementDB");

    // Version 1 is the OFF-01 empty bootstrap. Version 2 is the OFF-02
    // initial schema. Keep released declarations and add a higher version
    // only when a real schema change is required; see docs/database/dexie-migrations.md.
    this.version(1).stores({});
    this.version(2).stores({
      products:
        "&id, sku, barcode, barcodeKey, name, nameLowercase, category, isDeleted, updatedAt, cachedAt",
      stockBatches:
        "&id, productId, batchNumber, expiryDate, [productId+expiryDate], updatedAt",
      stockTransactions:
        "&id, productId, batchId, type, createdAt, performedBy, [productId+createdAt], [batchId+createdAt]",
      syncQueue:
        "&id, userId, entityType, entityId, operation, status, createdAt, updatedAt, nextRetryAt, [status+nextRetryAt], [userId+status]",
      users: "&id, email, role, isActive, updatedAt",
      notificationLogs:
        "&id, userId, notificationId, type, channel, status, createdAt, deliveredAt, [userId+createdAt], [status+createdAt]",
    });

    // Version 3 adds cross-tab leases, retry classification, conflict records,
    // and migration metadata. Existing rows are retained by Dexie.
    this.version(3).stores({
      products: "&id, sku, barcode, barcodeKey, name, nameLowercase, category, isDeleted, updatedAt, cachedAt",
      stockBatches: "&id, productId, batchNumber, expiryDate, [productId+expiryDate], updatedAt",
      stockTransactions: "&id, productId, batchId, type, createdAt, performedBy, [productId+createdAt], [batchId+createdAt]",
      syncQueue: "&id, userId, entityType, entityId, operation, status, createdAt, updatedAt, nextRetryAt, leaseExpiresAt, [status+nextRetryAt], [userId+status]",
      users: "&id, email, role, isActive, updatedAt",
      notificationLogs: "&id, userId, notificationId, type, channel, status, createdAt, deliveredAt, [userId+createdAt], [status+createdAt]",
      syncConflicts: "&id, userId, operationId, entityType, entityId, kind, status, createdAt",
      syncMetadata: "&key, updatedAt",
    });

    // Dexie/IndexedDB emits `blocked` when another tab still holds an older
    // connection. Do not force-close or delete that tab's database; explain
    // how the user can unblock the upgrade.
    this.on("blocked", () => {
      console.warn(
        "StockManagementDB upgrade is blocked by another open tab. Close or refresh older application tabs to continue.",
      );
    });

    // Release this tab's connection when another tab requests a newer schema.
    // This is the normal cooperative IndexedDB version-change lifecycle.
    this.on("versionchange", () => {
      this.close();
    });
  }
}

/** Shared database instance; importing this module does not open IndexedDB. */
export const dexieDb = new StockManagementDatabase();

let openingDatabase: Promise<StockManagementDatabase> | undefined;
// let legacyMigration: Promise<void> | undefined;

// async function ensureLegacyMigration(target: StockManagementDatabase): Promise<void> {
//   if (!legacyMigration) {
//     legacyMigration = import("./legacy-migration")
//       .then(({ migrateLegacyStockDatabase }) => migrateLegacyStockDatabase(target))
//       .finally(() => { legacyMigration = undefined; });
//   }
//   await legacyMigration;
// }

/** Opens the local database on demand. Call this from browser-side code only. */
export function openDexieDatabase(): Promise<StockManagementDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(
      new DexieDatabaseInitializationError(
        "IndexedDB is unavailable. Open the application in a browser that supports IndexedDB.",
      ),
    );
  }

  if (dexieDb.isOpen()) {
   return Promise.resolve(dexieDb);
  }

  if (openingDatabase) {
    return openingDatabase;
  }

  const opening = dexieDb
    .open()
    .then(async () => {
      return dexieDb;
    })
    .catch((error: unknown) => {
      const errorName =
        typeof error === "object" && error !== null && "name" in error
          ? String(error.name)
          : "";

      if (["UpgradeError", "VersionError", "AbortError"].includes(errorName)) {
        throw new DexieDatabaseUpgradeError(error);
      }

      throw new DexieDatabaseInitializationError(
        "Unable to open the StockManagementDB IndexedDB database. Check browser storage permissions and close older application tabs if an upgrade is pending.",
        error,
      );
    })
    .finally(() => {
      openingDatabase = undefined;
    });

  openingDatabase = opening;
  return opening;
}
