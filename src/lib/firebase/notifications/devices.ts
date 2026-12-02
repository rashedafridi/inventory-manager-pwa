
import {
  doc,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";

import {
  getFirebaseAuth,
  getDb,
} from "@/lib/firebase/client";

export class NotificationClientError extends Error {
  constructor(
    message: string,
    public readonly code: string = "notification-error"
  ) {
    super(message);
    this.name = "NotificationClientError";
  }
}

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateDeviceId(deviceId: string) {
  if (!UUID_V4_REGEX.test(deviceId)) {
    throw new NotificationClientError(
      "Invalid device ID.",
      "invalid-argument"
    );
  }
}

function validateToken(token: string) {
  const value = token.trim();

  if (value.length < 40 || value.length > 4096) {
    throw new NotificationClientError(
      "The FCM token is invalid.",
      "invalid-argument"
    );
  }

  return value;
}

/**
 * Registers or updates the current browser's FCM device token.
 */
export async function registerNotificationDevice(
  token: string,
  deviceId: string
): Promise<{ registered: true }> {
  const auth = getFirebaseAuth();
  const db = getDb();

  const user = auth.currentUser;

  if (!user) {
    throw new NotificationClientError(
      "Authentication is required.",
      "unauthenticated"
    );
  }

  validateDeviceId(deviceId);

  const validatedToken = validateToken(token);

  const deviceRef = doc(
    db,
    "users",
    user.uid,
    "devices",
    deviceId
  );

  await runTransaction(db, async (transaction) => {
    const existing = await transaction.get(deviceRef);

    transaction.set(
      deviceRef,
      {
        token: validatedToken,
        platform: "web",
        active: true,
        updatedAt: serverTimestamp(),
        lastSeenAt: serverTimestamp(),
        ...(!existing.exists()
          ? { createdAt: serverTimestamp() }
          : {}),
      },
      { merge: true }
    );
  });

  return { registered: true };
}

/**
 * Deactivates a device's push notifications.
 * The device record is retained for auditing.
 */
export async function deactivateNotificationDevice(
  deviceId: string
): Promise<{ deactivated: true }> {
  const auth = getFirebaseAuth();
  const db = getDb();

  const user = auth.currentUser;

  if (!user) {
    throw new NotificationClientError(
      "Authentication is required.",
      "unauthenticated"
    );
  }

  validateDeviceId(deviceId);

  const deviceRef = doc(
    db,
    "users",
    user.uid,
    "devices",
    deviceId
  );

  await runTransaction(db, async (transaction) => {
    const existing = await transaction.get(deviceRef);

    if (existing.exists()) {
      transaction.set(
        deviceRef,
        {
          active: false,
          deactivatedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } else {
      transaction.set(deviceRef, {
        active: false,
        deactivatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  });

  return { deactivated: true };
}

// Usage:

// import {
//   registerNotificationDevice,
//   deactivateNotificationDevice,
// } from "@/lib/firebase/notifications/devices";

// // After obtaining the FCM token:
// await registerNotificationDevice(fcmToken, deviceId);

// // When disabling notifications or logging out:
// await deactivateNotificationDevice(deviceId);