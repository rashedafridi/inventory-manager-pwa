import type { Env, JsonMap } from "./types";
import { sendExpiryEmail } from "./email";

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
type DeliveryChannel = "push" | "email";

const OAUTH_SCOPE =
  "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging";
const REMINDERS = [30, 7, 1, 0, -1];
const LEASE_MS = 4 * 60_000;
const MAX_ATTEMPTS = 6;

function log(
  level: "info" | "warn" | "error",
  event: string,
  details: JsonMap = {},
) {
  console[level](
    JSON.stringify({ level, event, ...details, at: new Date().toISOString() }),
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
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

let cachedAccessToken: { token: string; expiresAt: number } | undefined;
async function googleAccessToken(env: Env): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000)
    return cachedAccessToken.token;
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
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok)
    throw new Error(`Google OAuth token request failed (${response.status}).`);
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

function projectBase(env: Env) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents`;
}

function encodeValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number")
    return Number.isInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value))
    return { arrayValue: { values: value.map(encodeValue) } };
  if (typeof value === "object")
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
  if ("arrayValue" in value)
    return (value.arrayValue?.values ?? []).map(decodeValue);
  if ("mapValue" in value)
    return Object.fromEntries(
      Object.entries(value.mapValue?.fields ?? {}).map(([key, item]) => [
        key,
        decodeValue(item),
      ]),
    );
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
    const error = new Error(`Firestore request failed (${response.status}).`);
    Object.assign(error, {
      status: response.status,
      responseBody: body.slice(0, 500),
    });
    throw error;
  }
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
    headers: { authorization: `Bearer ${token}` },
  });
  if (response.status === 404) return null;
  if (!response.ok)
    throw new Error(`Firestore document read failed (${response.status}).`);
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
    const query = new URLSearchParams({ pageSize: String(pageSize) });
    if (pageToken) query.set("pageToken", pageToken);
    const result = await firestoreRequest<{
      documents?: FirestoreDoc[];
      nextPageToken?: string;
    }>(env, `/${path}?${query}`);
    output.push(...(result.documents ?? []));
    pageToken = result.nextPageToken ?? "";
  } while (pageToken && output.length < 10000);
  return output;
}

async function queryBatches(env: Env, cutoff: string): Promise<FirestoreDoc[]> {
  const structuredQuery = {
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
    orderBy: [{ field: { fieldPath: "expiryDate" }, direction: "ASCENDING" }],
    limit: Math.max(
      1,
      Math.min(Number(env.MAX_BATCHES_PER_RUN ?? 5000), 10000),
    ),
  };
  const rows = await firestoreRequest<Array<{ document?: FirestoreDoc }>>(
    env,
    ":runQuery",
    { method: "POST", body: JSON.stringify({ structuredQuery }) },
  );
  return rows.flatMap((row) => (row.document ? [row.document] : []));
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
    if (interval > 0 && days <= interval && (next === undefined || days > next))
      return interval;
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
) {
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
  if (response.status === 409 || response.status === 400) return false;
  if (!response.ok)
    throw new Error(`Notification history write failed (${response.status}).`);
  return true;
}

async function claimDelivery(
  env: Env,
  deliveryId: string,
  metadata: JsonMap,
): Promise<{ claimed: boolean; attempt: number; updateTime?: string }> {
  const path = `notificationDeliveries/${deliveryId}`;
  const existing = await getDocument(env, path);
  const now = Date.now();
  if (existing) {
    const data = decodeDoc(existing);
    if (data.status === "sent" || data.status === "failed_permanent")
      return { claimed: false, attempt: Number(data.attemptCount ?? 0) };
    const currentAttempt = Number(data.attemptCount ?? 0);
    if (currentAttempt >= MAX_ATTEMPTS)
      return { claimed: false, attempt: currentAttempt };
    const lease =
      typeof data.leaseExpiresAt === "string"
        ? Date.parse(data.leaseExpiresAt)
        : 0;
    const retryAt =
      typeof data.nextRetryAt === "string" ? Date.parse(data.nextRetryAt) : 0;
    if (data.status === "processing" && lease > now)
      return { claimed: false, attempt: Number(data.attemptCount ?? 0) };
    if (data.status === "failed" && retryAt > now)
      return { claimed: false, attempt: Number(data.attemptCount ?? 0) };
    const attempt = Number(data.attemptCount ?? 0) + 1;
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
    ])
      updateUrl.searchParams.append("updateMask.fieldPaths", field);
    const response = await fetch(updateUrl.toString(), {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        fields: {
          status: encodeValue("processing"),
          attemptCount: encodeValue(attempt),
          leaseExpiresAt: encodeValue(new Date(now + LEASE_MS)),
          updatedAt: encodeValue(new Date()),
        },
      }),
    });
    if (response.status === 409 || response.status === 400)
      return { claimed: false, attempt };
    if (!response.ok)
      throw new Error(
        `Unable to reclaim notification delivery (${response.status}).`,
      );
    const updated = (await response.json()) as FirestoreDoc;
    return { claimed: true, attempt, updateTime: updated.updateTime };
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
          status: encodeValue("processing"),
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
  if (response.status === 409 || response.status === 400)
    return { claimed: false, attempt: 1 };
  if (!response.ok)
    throw new Error(
      `Unable to create notification claim (${response.status}).`,
    );
  const created = (await response.json()) as FirestoreDoc;
  return { claimed: true, attempt: 1, updateTime: created.updateTime };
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
) {
  const token = await googleAccessToken(env);
  const fields: Record<string, FirestoreValue> = {
    status: encodeValue(
      result.sent ? "sent" : result.permanent ? "failed_permanent" : "failed",
    ),
    updatedAt: encodeValue(new Date()),
    leaseExpiresAt: encodeValue(null),
    nextRetryAt: encodeValue(result.retryAt ? new Date(result.retryAt) : null),
    errorCode: encodeValue(
      result.errorCode ? result.errorCode.slice(0, 100) : null,
    ),
  };
  if (result.providerMessageId)
    fields.providerMessageId = encodeValue(result.providerMessageId);
  const updateUrl = new URL(
    `${projectBase(env)}/notificationDeliveries/${deliveryId}`,
  );
  if (claimUpdateTime)
    updateUrl.searchParams.set("currentDocument.updateTime", claimUpdateTime);
  for (const field of Object.keys(fields))
    updateUrl.searchParams.append("updateMask.fieldPaths", field);
  const response = await fetch(updateUrl.toString(), {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ fields }),
  });
  if (!response.ok)
    throw new Error(
      `Unable to persist notification delivery result (${response.status}).`,
    );
}

function retryAt(attempt: number): number | undefined {
  if (attempt >= MAX_ATTEMPTS) return undefined;
  return (
    Date.now() +
    [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000, 12 * 60 * 60_000][
      Math.min(attempt - 1, 4)
    ]
  );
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
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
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
            type: days < 0 ? "expired" : "expiry_warning",
            title:
              days < 0 ? "Expired stock needs review" : "Stock expiry reminder",
            body: "A stock batch needs your attention. Open Inventory Manager to review it.",
            destinationUrl: `/notifications?notification=${encodeURIComponent(notificationId)}`,
          },
          webpush: { headers: { TTL: "86400", Urgency: "normal" } },
        },
      }),
    },
  );
  const body = (await response.json().catch(() => ({}))) as {
    name?: string;
    error?: { status?: string; message?: string };
  };
  if (!response.ok) {
    const code = body.error?.status ?? `fcm-${response.status}`;
    if (code === "UNREGISTERED" || code === "NOT_FOUND")
      return {
        sent: false,
        errorCode: code,
        invalidToken: true,
        permanent: true,
      };
    return {
      sent: false,
      errorCode: code,
      permanent:
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 429,
    };
  }
  return { sent: true, providerMessageId: body.name };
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
) {
  const claim = await claimDelivery(env, deliveryId, metadata);
  if (!claim.claimed) return;
  try {
    const result = await work();
    const next =
      result.sent || result.permanent ? undefined : retryAt(claim.attempt);
    const exhausted = !result.sent && !result.permanent && !next;
    await finishDelivery(env, deliveryId, claim.updateTime, {
      sent: result.sent,
      permanent: result.permanent || exhausted,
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
            body: JSON.stringify({ fields: { active: encodeValue(false) } }),
          },
        );
      } catch (error) {
        log("warn", "invalid_device_token_deactivation_failed", {
          deliveryId,
          error: error instanceof Error ? error.message : "unknown",
        });
      }
    }
    log(result.sent ? "info" : "warn", "notification_delivery_finished", {
      channel,
      deliveryId,
      attempt: claim.attempt,
      status: result.sent ? "sent" : "failed",
      errorCode: result.errorCode,
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "delivery-error";
    const next = retryAt(claim.attempt);
    await finishDelivery(env, deliveryId, claim.updateTime, {
      sent: false,
      permanent: !next,
      errorCode: code,
      retryAt: next,
    });
    log("error", "notification_delivery_error", {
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

async function loadNotificationRecipients(
  env: Env,
  userDocs: FirestoreDoc[],
): Promise<NotificationRecipient[]> {
  const eligible = userDocs.flatMap((userDoc) => {
    const userId = userDoc.name.split("/").pop() ?? "";
    const user = decodeDoc(userDoc);
    const preferences = (user.notificationPreferences ?? {}) as JsonMap;
    if (
      !userId ||
      user.isActive !== true ||
      (preferences.pushEnabled !== true && preferences.emailEnabled !== true)
    )
      return [];
    return [{ userId, user, wantsPush: preferences.pushEnabled === true }];
  });
  const recipients: NotificationRecipient[] = [];
  for (let offset = 0; offset < eligible.length; offset += 25) {
    const group = eligible.slice(offset, offset + 25);
    const resolved = await Promise.all(
      group.map(async (candidate) => {
        try {
          const devices = candidate.wantsPush
            ? await listCollection(
                env,
                `users/${encodeURIComponent(candidate.userId)}/devices`,
                100,
              )
            : [];
          return { userId: candidate.userId, user: candidate.user, devices };
        } catch (error) {
          log("error", "notification_device_load_failed", {
            userId: candidate.userId,
            error: error instanceof Error ? error.message : "unknown",
          });
          // Preserve email delivery even when this user's push-device lookup fails.
          return {
            userId: candidate.userId,
            user: candidate.user,
            devices: [],
          };
        }
      }),
    );
    recipients.push(...resolved);
  }
  return recipients;
}

async function processBatch(
  env: Env,
  batchDoc: FirestoreDoc,
  today: string,
  users: NotificationRecipient[],
) {
  const batch = decodeDoc(batchDoc);
  const expiryDate =
    typeof batch.expiryDate === "string" ? batch.expiryDate : "";
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) ||
    !Number.isFinite(Date.parse(`${expiryDate}T00:00:00Z`)) ||
    new Date(`${expiryDate}T00:00:00Z`).toISOString().slice(0, 10) !==
      expiryDate ||
    Number(batch.quantity ?? 0) <= 0
  )
    return;
  const days = dayDifference(expiryDate, today);
  const productId = String(batch.productId ?? "");
  if (!productId) return;
  const productDoc = await getDocument(
    env,
    `products/${encodeURIComponent(productId)}`,
  );
  if (!productDoc) return;
  const product = decodeDoc(productDoc);
  if (product.isDeleted === true) return;

  for (const recipient of users) {
    const { userId, user, devices } = recipient;
    if (!userId || user.isActive !== true) continue;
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

      const notificationType = days < 0 ? "expired" : "expiry_warning";
      const eventKey = [
        env.FIREBASE_PROJECT_ID,
        userId,
        productId,
        String(batchDoc.name.split("/").pop()),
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
      await createNotification(env, notificationId, {
        id: notificationId,
        userId,
        type: notificationType,
        title,
        message,
        status: "unread",
        relatedProductId: productId,
        relatedBatchId: String(batchDoc.name.split("/").pop()),
        expiryDate,
        daysRemaining: days,
        destinationUrl: `/products/${encodeURIComponent(productId)}`,
        createdAt: new Date(),
        reminderIntervalDays: reminder,
      });

      if (pushEnabled) {
        for (const deviceDoc of devices) {
          const device = decodeDoc(deviceDoc);
          if (device.active !== true || typeof device.token !== "string")
            continue;
          const deviceId = deviceDoc.name.split("/").pop() ?? "";
          const deliveryId = await sha256(`${notificationId}|push|${deviceId}`);
          await deliver(
            env,
            "push",
            deliveryId,
            {
              channel: "push",
              notificationId,
              userId,
              productId,
              batchId: String(batchDoc.name.split("/").pop()),
              daysRemaining: days,
              reminderIntervalDays: reminder,
              devicePath: `users/${encodeURIComponent(userId)}/devices/${encodeURIComponent(deviceId)}`,
            },
            () => sendPush(env, device, notificationId, days),
            `users/${encodeURIComponent(userId)}/devices/${encodeURIComponent(deviceId)}`,
          );
        }
      }
      if (emailEnabled && typeof user.email === "string" && user.email) {
        const deliveryId = await sha256(`${notificationId}|email|${userId}`);
        await deliver(
          env,
          "email",
          deliveryId,
          {
            channel: "email",
            notificationId,
            userId,
            productId,
            batchId: String(batchDoc.name.split("/").pop()),
            daysRemaining: days,
            reminderIntervalDays: reminder,
          },
          () =>
            sendExpiryEmail(
              env,
              user.email as string,
              product,
              batch,
              days,
              notificationId,
              deliveryId,
            ),
        );
      }
    } catch (error) {
      log("error", "expiry_recipient_failed", {
        userId,
        batchId: batchDoc.name.split("/").pop(),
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
  const now = { timestampValue: new Date().toISOString() };
  const structuredQuery = {
    from: [{ collectionId: "notificationDeliveries" }],
    where: {
      compositeFilter: {
        op: "AND",
        filters: [
          {
            fieldFilter: {
              field: { fieldPath: "status" },
              op: "EQUAL",
              value: { stringValue: "failed" },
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
    limit: 500,
  };
  const failed = await firestoreRequest<Array<{ document?: FirestoreDoc }>>(
    env,
    ":runQuery",
    { method: "POST", body: JSON.stringify({ structuredQuery }) },
  );
  const abandonedQuery = {
    from: [{ collectionId: "notificationDeliveries" }],
    where: {
      compositeFilter: {
        op: "AND",
        filters: [
          {
            fieldFilter: {
              field: { fieldPath: "status" },
              op: "EQUAL",
              value: { stringValue: "processing" },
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
    limit: 500,
  };
  const abandoned = await firestoreRequest<Array<{ document?: FirestoreDoc }>>(
    env,
    ":runQuery",
    {
      method: "POST",
      body: JSON.stringify({ structuredQuery: abandonedQuery }),
    },
  );
  const unique = new Map<string, FirestoreDoc>();
  for (const row of [...failed, ...abandoned])
    if (row.document) unique.set(row.document.name, row.document);
  return [...unique.values()];
}

async function retryDueDeliveries(env: Env) {
  const due = await queryDueDeliveries(env);
  for (const doc of due) {
    const data = decodeDoc(doc);
    const deliveryId = doc.name.split("/").pop() ?? "";
    const notificationId = String(data.notificationId ?? "");
    const userId = String(data.userId ?? "");
    const productId = String(data.productId ?? "");
    const batchId = String(data.batchId ?? "");
    const days = Number(data.daysRemaining);
    const reminderInterval = Number(data.reminderIntervalDays);
    if (
      !deliveryId ||
      !notificationId ||
      !userId ||
      !productId ||
      !batchId ||
      !Number.isFinite(days) ||
      !Number.isFinite(reminderInterval)
    )
      continue;
    try {
      const [userDoc, productDoc, batchDoc, notificationDoc] =
        await Promise.all([
          getDocument(env, `users/${encodeURIComponent(userId)}`),
          getDocument(env, `products/${encodeURIComponent(productId)}`),
          getDocument(env, `stockBatches/${encodeURIComponent(batchId)}`),
          getDocument(
            env,
            `notifications/${encodeURIComponent(notificationId)}`,
          ),
        ]);
      if (!userDoc || !productDoc || !batchDoc || !notificationDoc) {
        await finishDelivery(env, deliveryId, doc.updateTime, {
          sent: false,
          permanent: true,
          errorCode: "notification-context-missing",
        });
        continue;
      }
      const user = decodeDoc(userDoc);
      const product = decodeDoc(productDoc);
      const batch = decodeDoc(batchDoc);
      const channel = data.channel as DeliveryChannel;
      const prefs = (user.notificationPreferences ?? {}) as JsonMap;
      const configuredIntervals = Array.isArray(prefs.expiryReminderDays)
        ? prefs.expiryReminderDays.map(Number)
        : [];
      const notificationData = decodeDoc(notificationDoc);
      const currentDays =
        typeof batch.expiryDate === "string"
          ? dayDifference(
              batch.expiryDate,
              businessDateAt(new Date(), env.BUSINESS_TIME_ZONE || "UTC"),
            )
          : Number.NaN;
      const currentInterval = Number.isFinite(currentDays)
        ? reminderFor(currentDays, configuredIntervals)
        : null;
      if (
        user.isActive !== true ||
        product.isDeleted === true ||
        Number(batch.quantity ?? 0) <= 0 ||
        !configuredIntervals.includes(reminderInterval) ||
        batch.expiryDate !== notificationData.expiryDate ||
        currentInterval !== reminderInterval
      ) {
        await finishDelivery(env, deliveryId, doc.updateTime, {
          sent: false,
          permanent: true,
          errorCode: "delivery-no-longer-eligible",
        });
        continue;
      }
      if (channel === "email") {
        if (prefs.emailEnabled !== true || typeof user.email !== "string") {
          await finishDelivery(env, deliveryId, doc.updateTime, {
            sent: false,
            permanent: true,
            errorCode: "email-preference-disabled",
          });
          continue;
        }
        await deliver(env, "email", deliveryId, {}, () =>
          sendExpiryEmail(
            env,
            user.email as string,
            product,
            batch,
            currentDays,
            notificationId,
            deliveryId,
          ),
        );
      } else if (channel === "push" && typeof data.devicePath === "string") {
        if (prefs.pushEnabled !== true) {
          await finishDelivery(env, deliveryId, doc.updateTime, {
            sent: false,
            permanent: true,
            errorCode: "push-preference-disabled",
          });
          continue;
        }
        const deviceDoc = await getDocument(env, data.devicePath);
        if (!deviceDoc) {
          await finishDelivery(env, deliveryId, doc.updateTime, {
            sent: false,
            permanent: true,
            errorCode: "device-registration-missing",
          });
          continue;
        }
        const device = decodeDoc(deviceDoc);
        if (device.active !== true || typeof device.token !== "string") {
          await finishDelivery(env, deliveryId, doc.updateTime, {
            sent: false,
            permanent: true,
            errorCode: "device-registration-inactive",
          });
          continue;
        }
        await deliver(
          env,
          "push",
          deliveryId,
          {},
          () => sendPush(env, device, notificationId, currentDays),
          data.devicePath,
        );
      }
    } catch (error) {
      log("error", "notification_retry_item_failed", {
        deliveryId,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }
  if (due.length)
    log("info", "notification_retry_sweep_completed", {
      candidates: due.length,
    });
}

export async function runExpiryNotificationJob(
  env: Env,
): Promise<{ batches: number; users: number }> {
  const timeZone = env.BUSINESS_TIME_ZONE || "UTC";
  const today = businessDateAt(new Date(), timeZone);
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const [batches, users] = await Promise.all([
    queryBatches(env, cutoff),
    listCollection(env, "users", 250),
  ]);
  const recipients = await loadNotificationRecipients(env, users);
  let processed = 0;
  for (const batch of batches) {
    try {
      await processBatch(env, batch, today, recipients);
      processed++;
    } catch (error) {
      log("error", "expiry_batch_failed", {
        batchId: batch.name.split("/").pop(),
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }
  await retryDueDeliveries(env).catch((error) =>
    log("error", "notification_retry_sweep_failed", {
      error: error instanceof Error ? error.message : "unknown",
    }),
  );
  log("info", "expiry_job_completed", {
    businessDate: today,
    timeZone,
    batches: processed,
    users: recipients.length,
  });
  return { batches: processed, users: recipients.length };
}

export default {
  async scheduled(
    _controller: unknown,
    env: Env,
    context: { waitUntil(promise: Promise<unknown>): void },
  ) {
    context.waitUntil(
      runExpiryNotificationJob(env).catch((error) => {
        log("error", "expiry_job_failed", {
          error: error instanceof Error ? error.message : "unknown",
        });
        throw error;
      }),
    );
  },
  async fetch() {
    return new Response("Not Found", {
      status: 404,
      headers: { "cache-control": "no-store" },
    });
  },
};
