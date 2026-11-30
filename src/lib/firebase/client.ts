import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";

import {
  connectAuthEmulator,
  getAuth,
  setPersistence,
  browserLocalPersistence,
  type Auth,
} from "firebase/auth";

import {
  connectFirestoreEmulator,
  getFirestore,
  type Firestore,
} from "firebase/firestore";

import {
  connectStorageEmulator,
  getStorage,
  type FirebaseStorage,
} from "firebase/storage";

// import { initializeFirestore, memoryLocalCache } from "firebase/firestore";

import { getFirebaseConfig } from "@/lib/env";

let app: FirebaseApp | undefined;
let auth: Auth | undefined;
let firestore: Firestore | undefined;
let storage: FirebaseStorage | undefined;

let storageEmulatorConnected = false;

let authPersistencePromise: Promise<void> | undefined;

const useFirebaseEmulator =
  process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === "true";

export function getFirebaseApp(): FirebaseApp {
  if (!app) {
    app = getApps().length ? getApp() : initializeApp(getFirebaseConfig());
  }

  return app;
}

export function getFirebaseAuth(): Auth {
  if (typeof window === "undefined") {
    throw new Error(
      "Firebase Authentication can only be initialized in the browser.",
    );
  }

  if (!auth) {
    auth = getAuth(getFirebaseApp());

    if (useFirebaseEmulator) {
      // connectAuthEmulator(auth, `http://192.168.0.112:9099`, { disableWarnings: true });
      // connectAuthEmulator(auth, `http://192.168.0.110:9099`, { disableWarnings: true });
      connectAuthEmulator(auth, "http://127.0.0.1:9099", {
        disableWarnings: true,
      });
    }

    authPersistencePromise = setPersistence(auth, browserLocalPersistence);
  }

  return auth;
}

/**
 * Ensures Firebase Auth persistence has been configured
 * before authentication operations are performed.
 */
export async function initializeFirebaseAuth(): Promise<Auth> {
  const firebaseAuth = getFirebaseAuth();

  await authPersistencePromise;

  return firebaseAuth;
}

export function getDb(): Firestore {
  if (!firestore) {
    // firestore = initializeFirestore(getFirebaseApp(), {
    //   localCache: memoryLocalCache(),
    // });
    firestore = getFirestore(getFirebaseApp());

    if (useFirebaseEmulator) {
      connectFirestoreEmulator(firestore, "localhost", 8080);
      // connectFirestoreEmulator(firestore, "192.168.0.112", 8080);
    }
  }

  return firestore;
}

export function getFirebaseStorage(): FirebaseStorage {
  if (!storage) {
    storage = getStorage(getFirebaseApp());

    if (
      typeof window !== "undefined" &&
      useFirebaseEmulator &&
      !storageEmulatorConnected
    ) {
      connectStorageEmulator(storage, "127.0.0.1", 9199);

      storageEmulatorConnected = true;
    }
  }

  return storage;
}
