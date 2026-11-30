type PublicEnv = {
  appUrl: string;
  apiBaseUrl: string;
  firebase: {
    apiKey: string;
    authDomain: string;
    projectId: string;
    storageBucket: string;
    messagingSenderId: string;
    appId: string;
    vapidKey: string;
  };
};

// // don't Destructured process.env (Dynamic Lookups)
// Next.js does not read environment variables dynamically in the browser at runtime.
// Instead, during the build process, it searches your code for the exact string text process.env.NEXT_PUBLIC_YOUR_VAR and inlines/replaces it with the hardcoded value

export function getPublicEnv(): PublicEnv {
  const source = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ?? "",
    messagingSenderId:
      process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL ?? "",
    NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL ?? "",
    vapidKey: process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY || ""
  };
  const required: Record<string, string> = {
    apiKey: source.apiKey,
    authDomain: source.authDomain,
    projectId: source.projectId,
    storageBucket: source.storageBucket,
    messagingSenderId: source.messagingSenderId,
    appId: source.appId,
  };
  const missing = Object.entries(required)
    .filter(([, value]) => !value.trim())
    .map(([key]) => key);

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(", ")}`,
    );
  }

  const appUrl = source.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const apiBaseUrl = source.NEXT_PUBLIC_API_BASE_URL || "";

  try {
    new URL(appUrl);
    if (apiBaseUrl) new URL(apiBaseUrl);
  } catch {
    throw new Error("APP_URL or API_BASE_URL must be a valid URL.");
  }

  return {
    appUrl,
    apiBaseUrl,
    firebase: {
      apiKey: source.apiKey,
      authDomain: source.authDomain,
      projectId: source.projectId,
      storageBucket: source.storageBucket,
      messagingSenderId: source.messagingSenderId,
      appId: source.appId,
      vapidKey: source.vapidKey || "",
    },
  };
}

export function getFirebaseConfig() {
  return getPublicEnv().firebase;
}

// For example, later your Firebase initialization can use:
// import { getPublicEnv } from "@/lib/env";

// const env = getPublicEnv();

// const firebaseConfig = {
//   apiKey: env.firebase.apiKey,
//   authDomain: env.firebase.authDomain,
//   projectId: env.firebase.projectId,
//   storageBucket: env.firebase.storageBucket,
//   messagingSenderId: env.firebase.messagingSenderId,
//   appId: env.firebase.appId,
// };
