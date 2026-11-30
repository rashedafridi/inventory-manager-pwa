import { log } from "@/utils/log";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  Timestamp,
  type DocumentSnapshot,
} from "firebase/firestore";

import { getDb } from "@/lib/firebase/client";
import type { User as AppUser } from "@/typesAndConst/inventory";
import { UserRole } from "@/typesAndConst/inventory";
import { dexieDb, openDexieDatabase } from "@/lib/dexie/db";
import {
  toFirestoreTimestamp,
  fromFirestoreTimestamp,
} from "@/lib/firebase/converters";

function timestampToNumber(value: unknown): number {
  if (value instanceof Timestamp) {
    return fromFirestoreTimestamp(value);
  }

  if (typeof value === "number") {
    return value;
  }

  return Date.now();
}

function toAppUser(id: string, data: Record<string, unknown>): AppUser {
  return {
    id,
    email: String(data.email ?? ""),
    displayName: String(data.displayName ?? ""),
    role: data.role === UserRole.admin ? UserRole.admin : UserRole.Basic,
    isActive: data.isActive === true,
    createdAt: timestampToNumber(data.createdAt),
    updatedAt: timestampToNumber(data.updatedAt),
    ...(data.lastLoginAt !== undefined
      ? { lastLoginAt: timestampToNumber(data.lastLoginAt) }
      : {}),
    ...(data.notificationPreferences &&
    typeof data.notificationPreferences === "object"
      ? {
          notificationPreferences:
            data.notificationPreferences as AppUser["notificationPreferences"],
        }
      : {}),
  };
}

export async function getUserProfile(userId: string): Promise<AppUser | null> {
  log.log("userId :>> ", userId);
  const reference = doc(getDb(), "users", userId);
  const snapshot = await getDoc(reference);

  if (!snapshot.exists()) {
    return null;
  }

  return toAppUser(userId, snapshot.data());
}

/**
 * Creates a basic profile if one does not exist.
 * Existing roles are never overwritten during sign-in.
 */
export async function ensureUserProfile(user: {
  uid: string;
  email: string | null;
  displayName: string | null;
}): Promise<AppUser> {
  log.log("user.uid :>> ", user.uid);
  const reference = doc(getDb(), "users", user.uid);
  // const snapshot = await getDocFromServer(reference, { source: "server" });
  // const reference = doc(getDb(), "users", user.uid);
  const snapshot = await getDoc(reference);
  // const snapshot = await getDoc(reference, { source: "server" });
  log.log("snapshot :>> ", snapshot);
  log.log("snapshot.data() :>> ", snapshot.data());
  if (snapshot.exists()) {
    const profile = toAppUser(user.uid, snapshot.data());
    log.log("profile?.role :>> ", profile?.role);
    await updateDoc(reference, {
      lastLoginAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });

    return {
      ...profile,
      lastLoginAt: Date.now(),
      updatedAt: Date.now(),
    };
  }

  const now = Timestamp.now();
  const email = user.email ?? "";

  const profile: AppUser = {
    id: user.uid,
    email,
    displayName: user.displayName ?? email.split("@")[0] ?? "User",
    role: UserRole.Basic,
    isActive: true,
    createdAt: now.toMillis(),
    updatedAt: now.toMillis(),
    lastLoginAt: now.toMillis(),
  };

  await setDoc(reference, {
    ...profile,
    createdAt: now,
    updatedAt: now,
    lastLoginAt: now,
  });

  return profile;
}

export type CachedUserProfile = AppUser & {
  _cachedAt: number;
};

const PROFILE_CACHE_TTL = 7 * 24 * 60 * 60 * 1000;

export async function getCachedUserProfile(
  uid: string,
): Promise<CachedUserProfile | null> {
  await openDexieDatabase();
  const cached = (await dexieDb.users.get(uid)) as
    | CachedUserProfile
    | undefined;

  if (!cached) return null;

  if (!cached._cachedAt || Date.now() - cached._cachedAt > PROFILE_CACHE_TTL) {
    return null;
  }

  return cached;
}

export async function cacheUserProfile(profile: AppUser): Promise<void> {
  await openDexieDatabase();

  await dexieDb.users.put({
    ...profile,
    _cachedAt: Date.now(),
  } as CachedUserProfile);
}
