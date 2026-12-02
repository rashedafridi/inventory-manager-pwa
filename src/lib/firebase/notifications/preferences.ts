import {
  doc,
  getDoc,
  updateDoc,
  serverTimestamp,
} from "firebase/firestore";

import {
  getFirebaseAuth,
  getDb,
} from "@/lib/firebase/client";

import { NotificationClientError } from "./devices";

export interface NotificationPreferences {
  pushEnabled: boolean;
  emailEnabled: boolean;
  expiryReminderDays: number[];
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  pushEnabled: false,
  emailEnabled: false,
  expiryReminderDays: [30, 7, 1, 0, -1],
};

const ALLOWED_REMINDER_DAYS = [30, 7, 1, 0, -1];

function validatePreferences(
  value: unknown
): NotificationPreferences {
  if (!value || typeof value !== "object") {
    throw new NotificationClientError(
      "Invalid notification preferences.",
      "invalid-argument"
    );
  }

  const preferences = value as Record<string, unknown>;

  const days = preferences.expiryReminderDays;

  if (
    typeof preferences.pushEnabled !== "boolean" ||
    typeof preferences.emailEnabled !== "boolean" ||
    !Array.isArray(days) ||
    days.length > 5 ||
    days.some(
      (day) =>
        !Number.isInteger(day) ||
        !ALLOWED_REMINDER_DAYS.includes(day as number)
    )
  ) {
    throw new NotificationClientError(
      "Preferences must contain valid channel flags and reminder intervals.",
      "invalid-argument"
    );
  }

  return {
    pushEnabled: preferences.pushEnabled,
    emailEnabled: preferences.emailEnabled,
    expiryReminderDays: [...new Set(days as number[])].sort(
      (a, b) => b - a
    ),
  };
}

/**
 * Retrieves the current user's notification preferences.
 */
export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  const auth = getFirebaseAuth();
  const db = getDb();

  const user = auth.currentUser;

  if (!user) {
    throw new NotificationClientError(
      "Authentication is required.",
      "unauthenticated"
    );
  }

  const profileRef = doc(db, "users", user.uid);
  const profileSnapshot = await getDoc(profileRef);

  if (!profileSnapshot.exists()) {
    throw new NotificationClientError(
      "Your user profile was not found.",
      "not-found"
    );
  }

  const stored = profileSnapshot.data().notificationPreferences;

  if (!stored) {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }

  return validatePreferences(stored);
}

/**
 * Updates the current user's notification preferences.
 */
export async function updateNotificationPreferences(
  value: unknown
): Promise<NotificationPreferences> {
  const auth = getFirebaseAuth();
  const db = getDb();

  const user = auth.currentUser;

  if (!user) {
    throw new NotificationClientError(
      "Authentication is required.",
      "unauthenticated"
    );
  }

  const preferences = validatePreferences(value);

  const profileRef = doc(db, "users", user.uid);

  await updateDoc(profileRef, {
    notificationPreferences: preferences,
    updatedAt: serverTimestamp(),
  });

  return preferences;
}

// Usage example

// import {
//   getNotificationPreferences,
//   updateNotificationPreferences,
// } from "@/lib/firebase/notifications/preferences";

// // Load preferences
// const preferences = await getNotificationPreferences();

// // Save preferences
// await updateNotificationPreferences({
//   pushEnabled: true,
//   emailEnabled: false,
//   expiryReminderDays: [30, 7, 1, 0],
// });