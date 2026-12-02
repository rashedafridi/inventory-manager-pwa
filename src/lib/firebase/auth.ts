import {
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  type UserCredential,
} from "firebase/auth";

import { initializeFirebaseAuth } from "./client";

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

/**
 * Converts Firebase authentication errors into
 * safe, user-friendly messages.
 */
export function getAuthErrorMessage(error: unknown): string {
  console.error(error,"error")
  const code =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
      ? error.code
      : "";

  switch (code) {
    case "auth/invalid-email":
      return "Please enter a valid email address.";

    case "auth/invalid-credential":
    case "auth/user-not-found":
    case "auth/wrong-password":
      return "Invalid email or password.";

    case "auth/user-disabled":
      return "This account has been disabled. Please contact your administrator.";

    case "auth/too-many-requests":
      return "Too many login attempts. Please try again later.";

    case "auth/network-request-failed":
      return "Unable to connect. Check your internet connection and try again.";

    case "auth/operation-not-allowed":
      return "Email and password login is not enabled. Please contact your administrator.";

    default:
      return "Unable to sign in. Please try again.";
  }
}

/**
 * Signs in a user with email and password.
 *
 * Firebase handles credential verification and
 * session persistence.
 */
export async function loginWithEmailAndPassword(
  email: string,
  password: string
): Promise<UserCredential> {
  const normalizedEmail = email.trim();

  if (!normalizedEmail) {
    throw new AuthError("Email address is required.");
  }

  if (!password) {
    throw new AuthError("Password is required.");
  }

  try {
    const auth = await initializeFirebaseAuth();
    console.log('auth :>> ', {      auth,
      normalizedEmail,
      password});
    return await signInWithEmailAndPassword(
      auth,
      normalizedEmail,
      password
    );
  } catch (error) {
    console.error(error)
    if (error instanceof AuthError) {
      console.error(error)
      throw error;
    }

    throw new AuthError(getAuthErrorMessage(error));
  }
}


/**
 * Signs out the currently authenticated user.
 */
export async function logout(): Promise<void> {
  try {
    const auth = await initializeFirebaseAuth();

    await signOut(auth);
  } catch (error) {
    throw new AuthError(getAuthErrorMessage(error));
  }
}

/**
 * Sends a password recovery email.
 *
 * Uses a generic success response to avoid revealing
 * whether an email address has a registered account.
 */
export async function requestPasswordReset(
  email: string
): Promise<void> {
  const normalizedEmail = email.trim();

  if (!normalizedEmail) {
    throw new AuthError("Email address is required.");
  }

  try {
    const auth = await initializeFirebaseAuth();

    await sendPasswordResetEmail(auth, normalizedEmail, {
      url: `${window.location.origin}/auth/login`,
      handleCodeInApp: false,
    });
  } catch (error) {
    const code =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string"
        ? error.code
        : "";

    // Do not reveal whether the email is registered.
    if (code === "auth/user-not-found") {
      return;
    }

    if (code === "auth/invalid-email") {
      throw new AuthError("Please enter a valid email address.");
    }

    if (code === "auth/network-request-failed") {
      throw new AuthError(
        "Unable to connect. Check your internet connection and try again."
      );
    }

    throw new AuthError(
      "Unable to send the password recovery email. Please try again."
    );
  }
}

