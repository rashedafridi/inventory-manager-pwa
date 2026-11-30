import type { SyncFailureKind, SyncQueueItem } from "../../../types/inventory";

export interface ClassifiedSyncError {
  kind: SyncFailureKind;
  code: string;
  message: string;
  retryable: boolean;
  requiresAuthentication: boolean;
}

const AUTH_CODES = new Set(["unauthenticated", "auth/id-token-expired", "auth/user-token-expired", "auth/invalid-user-token"]);
const PERMISSION_CODES = new Set(["permission-denied", "forbidden", "auth/insufficient-permission"]);
const VALIDATION_CODES = new Set(["invalid-argument", "failed-precondition", "out-of-range"]);
const CONFLICT_CODES = new Set(["product-version-conflict", "insufficient-stock", "partial-operation", "stock-rejected", "already-exists"]);
const TRANSIENT_CODES = new Set(["unavailable", "deadline-exceeded", "resource-exhausted", "aborted", "network-error", "timeout"]);

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string") return error.code.toLowerCase();
  if (error instanceof TypeError && /fetch|network/i.test(error.message)) return "network-error";
  return "unknown";
}

export function classifySyncError(error: unknown): ClassifiedSyncError {
  const code = errorCode(error);
  const message = error instanceof Error ? error.message : String(error ?? "Unknown synchronization error");
  if (typeof error === "object" && error !== null && "conflictKind" in error && typeof error.conflictKind === "string") return { kind: "conflict", code, message, retryable: false, requiresAuthentication: false };
  if (AUTH_CODES.has(code) || code.includes("auth/")) return { kind: "authentication", code, message, retryable: false, requiresAuthentication: true };
  if (PERMISSION_CODES.has(code) || code.includes("permission")) return { kind: "permission", code, message, retryable: false, requiresAuthentication: false };
  if (CONFLICT_CODES.has(code)) return { kind: "conflict", code, message, retryable: false, requiresAuthentication: false };
  if (VALIDATION_CODES.has(code) || code.includes("invalid")) return { kind: "validation", code, message, retryable: false, requiresAuthentication: false };
  if (TRANSIENT_CODES.has(code) || code === "internal" || code.startsWith("5")) return { kind: "temporary", code, message, retryable: true, requiresAuthentication: false };
  return { kind: "unknown", code, message, retryable: false, requiresAuthentication: false };
}

export function calculateNextRetryAt(
  retryCount: number,
  options: { now?: number; baseDelayMs?: number; maxDelayMs?: number; random?: () => number } = {},
): number {
  const now = options.now ?? Date.now();
  const base = options.baseDelayMs ?? 2_000;
  const cap = options.maxDelayMs ?? 15 * 60_000;
  const random = options.random ?? Math.random;
  const exponent = Math.max(0, retryCount - 1);
  const delay = Math.min(cap, base * 2 ** exponent);
  const jitter = 0.5 + Math.max(0, Math.min(1, random())) * 0.5;
  return now + Math.floor(delay * jitter);
}

export function retryIsAllowed(item: SyncQueueItem): boolean {
  return item.retryCount < item.maxRetries && (item.failureKind === "temporary" || item.failureKind === "unknown");
}
