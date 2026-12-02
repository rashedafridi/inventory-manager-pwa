import type { Env, JsonMap } from "./types";
import { sendExpiryEmail, varifyEmail } from "./email";

export type { Env } from "./types";

type FirestoreDoc = {
  name: string;
  fields?: Record<string, FirestoreValue>;
  updateTime?: string;
};

type FirestoreValue = {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
  timestampValue?: string;
  mapValue?: { fields?: Record<string, FirestoreValue> };
  arrayValue?: { values?: FirestoreValue[] };
};

const enum DeliveryChannel {
  Push = "push",
  Email = "email",
}

const enum DeliveryStatus {
  Processing = "processing",
  Sent = "sent",
  Failed = "failed",
  FailedPermanent = "failed_permanent",
}

const enum NotificationType {
  Expired = "expired",
  ExpiryWarning = "expiry_warning",
}

const enum FcmErrorStatus {
  Unregistered = "UNREGISTERED",
  NotFound = "NOT_FOUND",
}

const enum LogLevel {
  Info = "info",
  Warn = "warn",
  Error = "error",
}

const OAUTH_SCOPE =
  "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging";

const REMINDERS = [30, 7, 1, 0, -1];
const LEASE_MS = 4 * 60_000;
const MAX_ATTEMPTS = 6;
const MAX_QUERY_RESULTS = 10_000;
const MAX_RETRY_CANDIDATES = 500;

function retriesDisabled(env: Env): boolean {
  return env.DISABLE_NOTIFICATION_RETRIES?.trim().toLowerCase() === "true";
}

function log(level: LogLevel, event: string, details: JsonMap = {}) {
  console[level](
    JSON.stringify({
      level,
      event,
      ...details,
      at: new Date().toISOString(),
    }),
  );
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);

  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function pemBytes(pem: string): ArrayBuffer {
  const body = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");

  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes.buffer;
}

let cachedAccessToken: { token: string; expiresAt: number } | undefined;

async function googleAccessToken(env: Env): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.token;
  }

  const now = Math.floor(Date.now() / 1000);

  const header = base64Url(
    new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })),
  );

  const claims = base64Url(
    new TextEncoder().encode(
      JSON.stringify({
        iss: env.FIREBASE_CLIENT_EMAIL,
        scope: OAUTH_SCOPE,
        aud: "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + 3600,
      }),
    ),
  );

  const unsigned = `${header}.${claims}`;

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemBytes(env.FIREBASE_PRIVATE_KEY),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      key,
      new TextEncoder().encode(unsigned),
    ),
  );

  const assertion = `${unsigned}.${base64Url(signature)}`;

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  if (!response.ok) {
    throw new Error(`Google OAuth token request failed (${response.status}).`);
  }

  const result = (await response.json()) as {
    access_token: string;
    expires_in: number;
  };

  cachedAccessToken = {
    token: result.access_token,
    expiresAt: Date.now() + result.expires_in * 1000,
  };

  return result.access_token;
}
function getFirestoreBaseUrl(env: Env): string {
  if (env.FIRESTORE_EMULATOR_HOST) {
    return `http://${env.FIRESTORE_EMULATOR_HOST}/v1/projects`;
  }

  return "https://firestore.googleapis.com/v1";
}
function projectBase(env: Env): string {
  return `${getFirestoreBaseUrl(env)}/${encodeURIComponent(
    env.FIREBASE_PROJECT_ID,
  )}/databases/(default)/documents`;
}

function encodeValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }

  if (typeof value === "string") {
    return { stringValue: value };
  }

  if (typeof value === "boolean") {
    return { booleanValue: value };
  }

  if (typeof value === "number") {
    return Number.isInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value };
  }

  if (value instanceof Date) {
    return { timestampValue: value.toISOString() };
  }

  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map(encodeValue),
      },
    };
  }

  if (typeof value === "object") {
    return {
      mapValue: {
        fields: Object.fromEntries(
          Object.entries(value as JsonMap).map(([key, entry]) => [
            key,
            encodeValue(entry),
          ]),
        ),
      },
    };
  }

  return { stringValue: String(value) };
}

function decodeValue(value?: FirestoreValue): unknown {
  if (!value) return undefined;

  if ("stringValue" in value) return value.stringValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return value.doubleValue;
  if ("booleanValue" in value) return value.booleanValue;
  if ("timestampValue" in value) return value.timestampValue;
  if ("nullValue" in value) return null;

  if ("arrayValue" in value) {
    return (value.arrayValue?.values ?? []).map(decodeValue);
  }

  if ("mapValue" in value) {
    return Object.fromEntries(
      Object.entries(value.mapValue?.fields ?? {}).map(([key, item]) => [
        key,
        decodeValue(item),
      ]),
    );
  }

  return undefined;
}

function decodeDoc(doc: FirestoreDoc): JsonMap {
  return Object.fromEntries(
    Object.entries(doc.fields ?? {}).map(([key, value]) => [
      key,
      decodeValue(value),
    ]),
  );
}

async function firestoreRequest<T>(
  env: Env,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const token = await googleAccessToken(env);
  console.log(
    "`${projectBase(env)}${path}` :>> ",
    `${projectBase(env)}${path}`,
  );
  const response = await fetch(`${projectBase(env)}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });

  if (!response.ok) {
    const body = await response.text();
    console.log("body :>> ", body);
    const error = new Error(`Firestore request failed (${response.status}).`);

    Object.assign(error, {
      status: response.status,
      responseBody: body.slice(0, 500),
    });

    throw error;
  }
  // const testresbody = await response.json();
  // console.log('testresbody :>> ', testresbody);
  return response.status === 204
    ? (undefined as T)
    : ((await response.json()) as T);
}

async function getDocument(
  env: Env,
  path: string,
): Promise<FirestoreDoc | null> {
  const token = await googleAccessToken(env);

  const response = await fetch(`${projectBase(env)}/${path}`, {
    headers: {
      authorization: `Bearer ${token}`,
    },
  });

  if (response.status === 404) return null;

  if (!response.ok) {
    throw new Error(`Firestore document read failed (${response.status}).`);
  }

  return (await response.json()) as FirestoreDoc;
}

async function listCollection(
  env: Env,
  path: string,
  pageSize = 100,
): Promise<FirestoreDoc[]> {
  const output: FirestoreDoc[] = [];
  let pageToken = "";

  do {
    const query = new URLSearchParams({
      pageSize: String(pageSize),
    });

    if (pageToken) {
      query.set("pageToken", pageToken);
    }

    const result = await firestoreRequest<{
      documents?: FirestoreDoc[];
      nextPageToken?: string;
    }>(env, `/${path}?${query}`);

    output.push(...(result.documents ?? []));
    pageToken = result.nextPageToken ?? "";
  } while (pageToken && output.length < MAX_QUERY_RESULTS);

  return output;
}

async function runQuery(
  env: Env,
  structuredQuery: JsonMap,
): Promise<FirestoreDoc[]> {
  const rows = await firestoreRequest<Array<{ document?: FirestoreDoc }>>(
    env,
    ":runQuery",
    {
      method: "POST",
      body: JSON.stringify({ structuredQuery }),
    },
  );

  return rows.flatMap((row) => (row.document ? [row.document] : []));
}

async function queryBatches(env: Env, cutoff: string): Promise<FirestoreDoc[]> {
  const limit = Math.max(
    1,
    Math.min(Number(env.MAX_BATCHES_PER_RUN ?? 5000), MAX_QUERY_RESULTS),
  );

  return runQuery(env, {
    from: [{ collectionId: "stockBatches" }],
    where: {
      compositeFilter: {
        op: "AND",
        filters: [
          {
            fieldFilter: {
              field: { fieldPath: "expiryDate" },
              op: "LESS_THAN_OR_EQUAL",
              value: { stringValue: cutoff },
            },
          },
          {
            fieldFilter: {
              field: { fieldPath: "quantity" },
              op: "GREATER_THAN",
              value: { integerValue: "0" },
            },
          },
        ],
      },
    },
    orderBy: [
      {
        field: { fieldPath: "expiryDate" },
        direction: "ASCENDING",
      },
    ],
    limit,
  });
}

export function businessDateAt(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return `${values.year}-${values.month}-${values.day}`;
}

function dayDifference(expiry: string, today: string): number {
  return Math.round(
    (Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) /
      86_400_000,
  );
}

function reminderFor(days: number, configured: number[]): number | null {
  const intervals = [
    ...new Set(configured.filter((value) => REMINDERS.includes(value))),
  ].sort((a, b) => b - a);

  for (let index = 0; index < intervals.length; index++) {
    const interval = intervals[index];
    const next = intervals[index + 1];

    if (interval === -1 && days < 0) return -1;
    if (interval === 0 && days === 0) return 0;

    if (
      interval > 0 &&
      days <= interval &&
      (next === undefined || days > next)
    ) {
      return interval;
    }
  }

  return null;
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );

  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function createNotification(
  env: Env,
  notificationId: string,
  data: JsonMap,
): Promise<boolean> {
  const fields = Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, encodeValue(value)]),
  );

  const url = `${projectBase(env)}/notifications/${notificationId}?currentDocument.exists=false`;
  const token = await googleAccessToken(env);

  const response = await fetch(url, {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ fields }),
  });

  if (response.status === 409 || response.status === 400) {
    return false;
  }

  if (!response.ok) {
    throw new Error(`Notification history write failed (${response.status}).`);
  }

  return true;
}

async function claimDelivery(
  env: Env,
  deliveryId: string,
  metadata: JsonMap,
): Promise<{
  claimed: boolean;
  attempt: number;
  updateTime?: string;
}> {
  const path = `notificationDeliveries/${deliveryId}`;
  const existing = await getDocument(env, path);
  const now = Date.now();
  const disableRetries = retriesDisabled(env);

  if (existing) {
    const data = decodeDoc(existing);
    const currentAttempt = Number(data.attemptCount ?? 0);

    if (
      data.status === DeliveryStatus.Sent ||
      data.status === DeliveryStatus.FailedPermanent
    ) {
      return {
        claimed: false,
        attempt: currentAttempt,
      };
    }

    // With retries disabled, only new delivery records can be claimed.
    if (disableRetries) {
      return {
        claimed: false,
        attempt: currentAttempt,
      };
    }

    if (currentAttempt >= MAX_ATTEMPTS) {
      return {
        claimed: false,
        attempt: currentAttempt,
      };
    }

    const lease =
      typeof data.leaseExpiresAt === "string"
        ? Date.parse(data.leaseExpiresAt)
        : 0;

    const retryAt =
      typeof data.nextRetryAt === "string" ? Date.parse(data.nextRetryAt) : 0;

    if (data.status === DeliveryStatus.Processing && lease > now) {
      return {
        claimed: false,
        attempt: currentAttempt,
      };
    }

    if (data.status === DeliveryStatus.Failed && retryAt > now) {
      return {
        claimed: false,
        attempt: currentAttempt,
      };
    }

    const attempt = currentAttempt + 1;
    const token = await googleAccessToken(env);
    const updateUrl = new URL(`${projectBase(env)}/${path}`);

    updateUrl.searchParams.set(
      "currentDocument.updateTime",
      existing.updateTime ?? "",
    );

    for (const field of [
      "status",
      "attemptCount",
      "leaseExpiresAt",
      "updatedAt",
    ]) {
      updateUrl.searchParams.append("updateMask.fieldPaths", field);
    }

    const response = await fetch(updateUrl.toString(), {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        fields: {
          status: encodeValue(DeliveryStatus.Processing),
          attemptCount: encodeValue(attempt),
          leaseExpiresAt: encodeValue(new Date(now + LEASE_MS)),
          updatedAt: encodeValue(new Date()),
        },
      }),
    });

    if (response.status === 409 || response.status === 400) {
      return {
        claimed: false,
        attempt,
      };
    }

    if (!response.ok) {
      throw new Error(
        `Unable to reclaim notification delivery (${response.status}).`,
      );
    }

    const updated = (await response.json()) as FirestoreDoc;

    return {
      claimed: true,
      attempt,
      updateTime: updated.updateTime,
    };
  }

  const token = await googleAccessToken(env);

  const response = await fetch(
    `${projectBase(env)}/${path}?currentDocument.exists=false`,
    {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        fields: {
          status: encodeValue(DeliveryStatus.Processing),
          attemptCount: encodeValue(1),
          createdAt: encodeValue(new Date()),
          updatedAt: encodeValue(new Date()),
          leaseExpiresAt: encodeValue(new Date(now + LEASE_MS)),
          ...Object.fromEntries(
            Object.entries(metadata).map(([key, value]) => [
              key,
              encodeValue(value),
            ]),
          ),
        },
      }),
    },
  );

  if (response.status === 409 || response.status === 400) {
    return {
      claimed: false,
      attempt: 1,
    };
  }

  if (!response.ok) {
    throw new Error(
      `Unable to create notification claim (${response.status}).`,
    );
  }

  const created = (await response.json()) as FirestoreDoc;

  return {
    claimed: true,
    attempt: 1,
    updateTime: created.updateTime,
  };
}

async function finishDelivery(
  env: Env,
  deliveryId: string,
  claimUpdateTime: string | undefined,
  result: {
    sent: boolean;
    permanent?: boolean;
    providerMessageId?: string;
    errorCode?: string;
    retryAt?: number;
  },
): Promise<void> {
  const token = await googleAccessToken(env);

  const fields: Record<string, FirestoreValue> = {
    status: encodeValue(
      result.sent
        ? DeliveryStatus.Sent
        : result.permanent
          ? DeliveryStatus.FailedPermanent
          : DeliveryStatus.Failed,
    ),
    updatedAt: encodeValue(new Date()),
    leaseExpiresAt: encodeValue(null),
    nextRetryAt: encodeValue(result.retryAt ? new Date(result.retryAt) : null),
    errorCode: encodeValue(
      result.errorCode ? result.errorCode.slice(0, 100) : null,
    ),
  };

  if (result.providerMessageId) {
    fields.providerMessageId = encodeValue(result.providerMessageId);
  }

  const updateUrl = new URL(
    `${projectBase(env)}/notificationDeliveries/${deliveryId}`,
  );

  if (claimUpdateTime) {
    updateUrl.searchParams.set("currentDocument.updateTime", claimUpdateTime);
  }

  for (const field of Object.keys(fields)) {
    updateUrl.searchParams.append("updateMask.fieldPaths", field);
  }

  const response = await fetch(updateUrl.toString(), {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ fields }),
  });

  if (!response.ok) {
    throw new Error(
      `Unable to persist notification delivery result (${response.status}).`,
    );
  }
}

function retryAt(attempt: number): number | undefined {
  if (attempt >= MAX_ATTEMPTS) return undefined;

  const delays = [
    60_000,
    5 * 60_000,
    30 * 60_000,
    2 * 60 * 60_000,
    12 * 60 * 60_000,
  ];

  return Date.now() + delays[Math.min(attempt - 1, delays.length - 1)];
}

async function sendPush(
  env: Env,
  device: JsonMap,
  notificationId: string,
  days: number,
) {
  const projectId = env.FCM_PROJECT_ID || env.FIREBASE_PROJECT_ID;
  const token = await googleAccessToken(env);

  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
      projectId,
    )}/messages:send`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        message: {
          token: String(device.token),
          data: {
            notificationId,
            type:
              days < 0
                ? NotificationType.Expired
                : NotificationType.ExpiryWarning,
            title:
              days < 0 ? "Expired stock needs review" : "Stock expiry reminder",
            body: "A stock batch needs your attention. Open Inventory Manager to review it.",
            destinationUrl: `/notifications?notification=${encodeURIComponent(
              notificationId,
            )}`,
          },
          webpush: {
            headers: {
              TTL: "86400",
              Urgency: "normal",
            },
          },
        },
      }),
    },
  );

  const body = (await response.json().catch(() => ({}))) as {
    name?: string;
    error?: {
      status?: string;
      message?: string;
    };
  };

  if (!response.ok) {
    const code = body.error?.status ?? `fcm-${response.status}`;

    if (
      code === FcmErrorStatus.Unregistered ||
      code === FcmErrorStatus.NotFound
    ) {
      return {
        sent: false,
        errorCode: code,
        invalidToken: true,
        permanent: true,
      };
    }

    return {
      sent: false,
      errorCode: code,
      permanent:
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 429,
    };
  }

  return {
    sent: true,
    providerMessageId: body.name,
  };
}

async function deliver(
  env: Env,
  channel: DeliveryChannel,
  deliveryId: string,
  metadata: JsonMap,
  work: () => Promise<{
    sent: boolean;
    providerMessageId?: string;
    errorCode?: string;
    permanent?: boolean;
    invalidToken?: boolean;
  }>,
  invalidTokenRef?: string,
): Promise<void> {
  const claim = await claimDelivery(env, deliveryId, metadata);

  if (!claim.claimed) return;

  try {
    const result = await work();

    const next = retriesDisabled(env)
      ? undefined
      : result.sent || result.permanent
        ? undefined
        : retryAt(claim.attempt);

    const exhausted =
      !retriesDisabled(env) && !result.sent && !result.permanent && !next;

    await finishDelivery(env, deliveryId, claim.updateTime, {
      sent: result.sent,
      permanent: result.permanent || exhausted || retriesDisabled(env),
      providerMessageId: result.providerMessageId,
      errorCode:
        result.errorCode ?? (exhausted ? "retry-exhausted" : undefined),
      retryAt: next,
    });

    if (result.invalidToken && invalidTokenRef) {
      try {
        const token = await googleAccessToken(env);

        await fetch(
          `${projectBase(env)}/${invalidTokenRef}?updateMask.fieldPaths=active`,
          {
            method: "PATCH",
            headers: {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              fields: {
                active: encodeValue(false),
              },
            }),
          },
        );
      } catch (error) {
        log(LogLevel.Warn, "invalid_device_token_deactivation_failed", {
          deliveryId,
          error: error instanceof Error ? error.message : "unknown",
        });
      }
    }

    log(
      result.sent ? LogLevel.Info : LogLevel.Warn,
      "notification_delivery_finished",
      {
        channel,
        deliveryId,
        attempt: claim.attempt,
        status: result.sent ? DeliveryStatus.Sent : DeliveryStatus.Failed,
        errorCode: result.errorCode,
      },
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : "delivery-error";

    const next = retriesDisabled(env) ? undefined : retryAt(claim.attempt);

    await finishDelivery(env, deliveryId, claim.updateTime, {
      sent: false,
      permanent: !next,
      errorCode: code,
      retryAt: next,
    });

    log(LogLevel.Error, "notification_delivery_error", {
      channel,
      deliveryId,
      attempt: claim.attempt,
      error: code,
    });
  }
}

interface NotificationRecipient {
  userId: string;
  user: JsonMap;
  devices: FirestoreDoc[];
}

function userIdFromDevicePath(path: string): string | null {
  const parts = path.split("/");
  const usersIndex = parts.lastIndexOf("users");

  if (
    usersIndex < 0 ||
    parts[usersIndex + 2] !== "devices" ||
    !parts[usersIndex + 1]
  ) {
    return null;
  }

  return parts[usersIndex + 1];
}

/**
 * Loads active devices with one collection-group query instead of
 * querying users/{userId}/devices separately for every user.
 */
async function loadActiveDevices(
  env: Env,
  eligibleUserIds: Set<string>,
): Promise<Map<string, FirestoreDoc[]>> {
  const result = new Map<string, FirestoreDoc[]>();

  if (eligibleUserIds.size === 0) return result;

  const devices = await runQuery(env, {
    from: [
      {
        collectionId: "devices",
        allDescendants: true,
      },
    ],
    where: {
      fieldFilter: {
        field: { fieldPath: "active" },
        op: "EQUAL",
        value: { booleanValue: true },
      },
    },
    limit: MAX_QUERY_RESULTS,
  });

  for (const device of devices) {
    const userId = userIdFromDevicePath(device.name);

    if (!userId || !eligibleUserIds.has(userId)) continue;

    const current = result.get(userId) ?? [];
    current.push(device);
    result.set(userId, current);
  }

  return result;
}

async function loadNotificationRecipients(
  env: Env,
  userDocs: FirestoreDoc[],
): Promise<NotificationRecipient[]> {
  const eligible: Array<{
    userId: string;
    user: JsonMap;
    wantsPush: boolean;
  }> = [];

  for (const userDoc of userDocs) {
    const userId = userDoc.name.split("/").pop() ?? "";
    const user = decodeDoc(userDoc);
    const preferences = (user.notificationPreferences ?? {}) as JsonMap;

    if (
      !userId ||
      user.isActive !== true ||
      (preferences.pushEnabled !== true && preferences.emailEnabled !== true)
    ) {
      continue;
    }

    eligible.push({
      userId,
      user,
      wantsPush: preferences.pushEnabled === true,
    });
  }

  const pushUserIds = new Set(
    eligible
      .filter((candidate) => candidate.wantsPush)
      .map((candidate) => candidate.userId),
  );

  let devicesByUser = new Map<string, FirestoreDoc[]>();

  if (pushUserIds.size > 0) {
    try {
      devicesByUser = await loadActiveDevices(env, pushUserIds);
    } catch (error) {
      log(LogLevel.Error, "notification_device_load_failed", {
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  return eligible.map((candidate) => ({
    userId: candidate.userId,
    user: candidate.user,
    devices: devicesByUser.get(candidate.userId) ?? [],
  }));
}

function isValidExpiryDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const parsed = Date.parse(`${value}T00:00:00Z`);

  return (
    Number.isFinite(parsed) &&
    new Date(parsed).toISOString().slice(0, 10) === value
  );
}

async function processBatch(
  env: Env,
  batchDoc: FirestoreDoc,
  today: string,
  users: NotificationRecipient[],
): Promise<void> {
  const batch = decodeDoc(batchDoc);
  const expiryDate = batch.expiryDate;
  const batchId = batchDoc.name.split("/").pop() ?? "";

  if (
    !batchId ||
    !isValidExpiryDate(expiryDate) ||
    Number(batch.quantity ?? 0) <= 0
  ) {
    return;
  }

  const days = dayDifference(expiryDate, today);
  const notificationType =
    days < 0 ? NotificationType.Expired : NotificationType.ExpiryWarning;

  for (const recipient of users) {
    const { userId, user, devices } = recipient;

    try {
      const prefs = (user.notificationPreferences ?? {}) as JsonMap;

      const configured = Array.isArray(prefs.expiryReminderDays)
        ? prefs.expiryReminderDays.map(Number)
        : [];

      const reminder = reminderFor(days, configured);

      if (reminder === null) continue;

      const pushEnabled = prefs.pushEnabled === true;
      const emailEnabled = prefs.emailEnabled === true;

      if (!pushEnabled && !emailEnabled) continue;

      const eventKey = [
        env.FIREBASE_PROJECT_ID,
        userId,
        batchId,
        notificationType,
        expiryDate,
        `${reminder}d`,
      ].join("|");

      const notificationId = await sha256(eventKey);

      const title =
        days < 0 ? "Expired stock needs review" : "Stock expiry reminder";

      const message =
        days < 0
          ? "A stock batch has passed its expiry date and needs review."
          : days === 0
            ? "A stock batch expires today."
            : `A stock batch expires in ${days} days.`;

      const destinationUrl = "/stock-batches";

      await createNotification(env, notificationId, {
        id: notificationId,
        userId,
        type: notificationType,
        title,
        message,
        status: "unread",
        relatedBatchId: batchId,
        expiryDate,
        daysRemaining: days,
        destinationUrl,
        createdAt: new Date(),
        reminderIntervalDays: reminder,
      });

      const batchSnapshot: JsonMap = {
        expiryDate,
        batchNumber: batch.batchNumber ?? null,
        quantity: batch.quantity ?? 0,
      };

      if (pushEnabled) {
        for (const deviceDoc of devices) {
          const device = decodeDoc(deviceDoc);

          if (
            device.active !== true ||
            typeof device.token !== "string" ||
            !device.token
          ) {
            continue;
          }

          const deviceId = deviceDoc.name.split("/").pop() ?? "";
          if (!deviceId) continue;

          const devicePath =
            `users/${encodeURIComponent(userId)}/devices/` +
            encodeURIComponent(deviceId);

          const deliveryId = await sha256(`${notificationId}|push|${deviceId}`);

          await deliver(
            env,
            DeliveryChannel.Push,
            deliveryId,
            {
              channel: DeliveryChannel.Push,
              notificationId,
              userId,
              batchId,
              batchSnapshot,
              daysRemaining: days,
              reminderIntervalDays: reminder,
              devicePath,
            },
            () => sendPush(env, device, notificationId, days),
            devicePath,
          );
        }
      }

      if (emailEnabled && typeof user.email === "string" && user.email) {
        const deliveryId = await sha256(`${notificationId}|email|${userId}`);

        await deliver(
          env,
          DeliveryChannel.Email,
          deliveryId,
          {
            channel: DeliveryChannel.Email,
            notificationId,
            userId,
            batchId,
            batchSnapshot,
            daysRemaining: days,
            reminderIntervalDays: reminder,
          },
          () =>
            sendExpiryEmail(
              env,
              user.email as string,
              batchSnapshot,
              days,
              notificationId,
              deliveryId,
            ),
        );
      }
    } catch (error) {
      log(LogLevel.Error, "expiry_recipient_failed", {
        userId,
        batchId,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }
}

export function expiryDaysRemaining(expiry: string, today: string): number {
  return dayDifference(expiry, today);
}

export function selectReminderInterval(
  days: number,
  configured: number[],
): number | null {
  return reminderFor(days, configured);
}

async function queryDueDeliveries(env: Env): Promise<FirestoreDoc[]> {
  const now = {
    timestampValue: new Date().toISOString(),
  };

  const [failed, abandoned] = await Promise.all([
    runQuery(env, {
      from: [{ collectionId: "notificationDeliveries" }],
      where: {
        compositeFilter: {
          op: "AND",
          filters: [
            {
              fieldFilter: {
                field: { fieldPath: "status" },
                op: "EQUAL",
                value: {
                  stringValue: DeliveryStatus.Failed,
                },
              },
            },
            {
              fieldFilter: {
                field: { fieldPath: "nextRetryAt" },
                op: "LESS_THAN_OR_EQUAL",
                value: now,
              },
            },
          ],
        },
      },
      limit: MAX_RETRY_CANDIDATES,
    }),
    runQuery(env, {
      from: [{ collectionId: "notificationDeliveries" }],
      where: {
        compositeFilter: {
          op: "AND",
          filters: [
            {
              fieldFilter: {
                field: { fieldPath: "status" },
                op: "EQUAL",
                value: {
                  stringValue: DeliveryStatus.Processing,
                },
              },
            },
            {
              fieldFilter: {
                field: { fieldPath: "leaseExpiresAt" },
                op: "LESS_THAN_OR_EQUAL",
                value: now,
              },
            },
          ],
        },
      },
      limit: MAX_RETRY_CANDIDATES,
    }),
  ]);

  const unique = new Map<string, FirestoreDoc>();

  for (const doc of [...failed, ...abandoned]) {
    unique.set(doc.name, doc);
  }

  return [...unique.values()];
}

async function markDeliveryPermanent(
  env: Env,
  deliveryId: string,
  updateTime: string | undefined,
  errorCode: string,
): Promise<void> {
  await finishDelivery(env, deliveryId, updateTime, {
    sent: false,
    permanent: true,
    errorCode,
  });
}

async function retryDueDeliveries(env: Env): Promise<void> {
  if (retriesDisabled(env)) return;

  const due = await queryDueDeliveries(env);

  for (const doc of due) {
    const data = decodeDoc(doc);
    const deliveryId = doc.name.split("/").pop() ?? "";
    const notificationId = String(data.notificationId ?? "");
    const userId = String(data.userId ?? "");
    const channel = data.channel as DeliveryChannel;
    const days = Number(data.daysRemaining);
    const reminderInterval = Number(data.reminderIntervalDays);
    const batch = (data.batchSnapshot ?? {}) as JsonMap;

    if (
      !deliveryId ||
      !notificationId ||
      !userId ||
      !Number.isFinite(days) ||
      !Number.isFinite(reminderInterval) ||
      !isValidExpiryDate(batch.expiryDate) ||
      (channel !== DeliveryChannel.Email && channel !== DeliveryChannel.Push)
    ) {
      continue;
    }

    try {
      // Product, batch, and notification documents are not reloaded.
      // The batch details required by the email are in batchSnapshot.
      const userDoc = await getDocument(
        env,
        `users/${encodeURIComponent(userId)}`,
      );

      if (!userDoc) {
        await markDeliveryPermanent(
          env,
          deliveryId,
          doc.updateTime,
          "notification-user-missing",
        );
        continue;
      }

      const user = decodeDoc(userDoc);
      const prefs = (user.notificationPreferences ?? {}) as JsonMap;

      const configuredIntervals = Array.isArray(prefs.expiryReminderDays)
        ? prefs.expiryReminderDays.map(Number)
        : [];

      const today = businessDateAt(new Date(), env.BUSINESS_TIME_ZONE || "UTC");

      const currentDays = dayDifference(batch.expiryDate as string, today);
      const currentInterval = reminderFor(currentDays, configuredIntervals);

      if (
        user.isActive !== true ||
        Number(batch.quantity ?? 0) <= 0 ||
        !configuredIntervals.includes(reminderInterval) ||
        currentInterval !== reminderInterval
      ) {
        await markDeliveryPermanent(
          env,
          deliveryId,
          doc.updateTime,
          "delivery-no-longer-eligible",
        );
        continue;
      }

      if (channel === DeliveryChannel.Email) {
        if (
          prefs.emailEnabled !== true ||
          typeof user.email !== "string" ||
          !user.email
        ) {
          await markDeliveryPermanent(
            env,
            deliveryId,
            doc.updateTime,
            "email-preference-disabled",
          );
          continue;
        }

        await deliver(env, DeliveryChannel.Email, deliveryId, {}, () =>
          sendExpiryEmail(
            env,
            user.email as string,
            batch,
            currentDays,
            notificationId,
            deliveryId,
          ),
        );

        continue;
      }

      if (prefs.pushEnabled !== true) {
        await markDeliveryPermanent(
          env,
          deliveryId,
          doc.updateTime,
          "push-preference-disabled",
        );
        continue;
      }

      const devicePath = String(data.devicePath ?? "");

      if (!devicePath) {
        await markDeliveryPermanent(
          env,
          deliveryId,
          doc.updateTime,
          "device-registration-missing",
        );
        continue;
      }

      const deviceDoc = await getDocument(env, devicePath);

      if (!deviceDoc) {
        await markDeliveryPermanent(
          env,
          deliveryId,
          doc.updateTime,
          "device-registration-missing",
        );
        continue;
      }

      const device = decodeDoc(deviceDoc);

      if (
        device.active !== true ||
        typeof device.token !== "string" ||
        !device.token
      ) {
        await markDeliveryPermanent(
          env,
          deliveryId,
          doc.updateTime,
          "device-registration-inactive",
        );
        continue;
      }

      await deliver(
        env,
        DeliveryChannel.Push,
        deliveryId,
        {},
        () => sendPush(env, device, notificationId, currentDays),
        devicePath,
      );
    } catch (error) {
      log(LogLevel.Error, "notification_retry_item_failed", {
        deliveryId,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  if (due.length > 0) {
    log(LogLevel.Info, "notification_retry_sweep_completed", {
      candidates: due.length,
    });
  }
}

export async function runExpiryNotificationJob(
  env: Env,
): Promise<{ batches: number; users: number }> {
  const timeZone = env.BUSINESS_TIME_ZONE || "UTC";
  const today = businessDateAt(new Date(), timeZone);

  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);

  const [batches, userDocs] = await Promise.all([
    queryBatches(env, cutoff),
    listCollection(env, "users", 250),
  ]);

  const recipients = await loadNotificationRecipients(env, userDocs);

  let processed = 0;

  for (const batch of batches) {
    try {
      await processBatch(env, batch, today, recipients);
      processed++;
    } catch (error) {
      log(LogLevel.Error, "expiry_batch_failed", {
        batchId: batch.name.split("/").pop(),
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  if (!retriesDisabled(env)) {
    await retryDueDeliveries(env).catch((error) => {
      log(LogLevel.Error, "notification_retry_sweep_failed", {
        error: error instanceof Error ? error.message : "unknown",
      });
    });
  }

  log(LogLevel.Info, "expiry_job_completed", {
    businessDate: today,
    timeZone,
    batches: processed,
    users: recipients.length,
    retriesDisabled: retriesDisabled(env),
  });

  return {
    batches: processed,
    users: recipients.length,
  };
}

export default {
  async scheduled(
    _controller: unknown,
    env: Env,
    context: { waitUntil(promise: Promise<unknown>): void },
  ) {
    context.waitUntil(
      runExpiryNotificationJob(env).catch((error) => {
        log(LogLevel.Error, "expiry_job_failed", {
          error: error instanceof Error ? error.message : "unknown",
        });

        throw error;
      }),
    );

    // context.waitUntil(
    //   sendPush(env, {token:"f0HrOONL4HPcydAgis7NV9:APA91bH5pA-IB3gQFIH-NHFyYL9fRkqoV7urYA88o6Li5sWUMc30k2jkixM2FG9l9n-uzFlYK27vDv06oyso3DLfqRkPwtviMtb9oVHm7QTyM8aeeGXZ5d8"}, "notificationId", 10).catch((error) => {
    //     log(LogLevel.Error, "expiry_job_failed", {
    //       error: error instanceof Error ? error.message : "unknown",
    //     });

    //     throw error;
    //   }),
    // );
    // context.waitUntil(
    //   sendExpiryEmail(
    //           env,
    //           "rashedafridi@gmail.com" as string,
    //           {name:"rashed"},
    //           {productId:"0ec2d96c-78b1-4b96-a681-dff73ad44a85",expiryDate:"11-10-2026", batchNumber:"0ec2d96c-78b1-4b96-a681-dff73ad44a85" , quantity:10000},
    //           10,
    //           "notificationId",
    //           "deliveryId0",
    //         ).catch((error) => {
    //     log(LogLevel.Error, "expiry_job_failed", {
    //       error: error instanceof Error ? error.message : "unknown",
    //     });

    //     throw error;
    //   }),
    // );
    // context.waitUntil(
    //   varifyEmail(env,  "rashedafridi@gmail.com" ).catch((error) => {
    //     log(LogLevel.Error, "expiry_job_failed", {
    //       error: error instanceof Error ? error.message : "unknown",
    //     });

    //     throw error;
    //   }),
    // );
  },

  async fetch() {
    return new Response("Not Found", {
      status: 404,
      headers: {
        "cache-control": "no-store",
      },
    });
  },
};
