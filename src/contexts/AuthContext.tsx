
"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

import {
  onIdTokenChanged,
  getIdTokenResult,
  type User as FirebaseUser,
} from "firebase/auth";

import { initializeFirebaseAuth } from "@/lib/firebase/client";
import { getAuthErrorMessage } from "@/lib/firebase/auth";

import {
  ensureUserProfile,
  getCachedUserProfile,
  cacheUserProfile,
} from "@/repositories/users.repository";

import type { User as AppUser } from "@/typesAndConst/inventory";

export type AuthStatus =
  | "loading"
  | "authenticated"
  | "unauthenticated"
  | "error";

export type ProfileStatus =
  | "loading"
  | "ready"
  | "error"
  | "not-loaded";

interface AuthContextValue {
  user: FirebaseUser | null;
  profile: AppUser | null;

  status: AuthStatus;
  profileStatus: ProfileStatus;

  isLoading: boolean;
  isAuthenticated: boolean;

  isAdmin: boolean;
  isAdminVerified: boolean;

  isOnline: boolean;
  isOffline: boolean;
  isOfflineSession: boolean;

  error: string | null;
  profileError: string | null;
}

const AuthContext = createContext<AuthContextValue | undefined>(
  undefined
);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<AppUser | null>(null);

  const [status, setStatus] = useState<AuthStatus>("loading");

  const [profileStatus, setProfileStatus] =
    useState<ProfileStatus>("not-loaded");

  const [isAdminVerified, setIsAdminVerified] = useState(false);
  const [isOfflineSession, setIsOfflineSession] = useState(false);

  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  const [error, setError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    let authChangeVersion = 0;

    let activeUser: FirebaseUser | null = null;

    let unsubscribe: (() => void) | undefined;

    function isCurrentVersion(version: number) {
      return isMounted && version === authChangeVersion;
    }

    function isNetworkError(error: unknown): boolean {
      if (!error || typeof error !== "object") return false;

      const code = "code" in error
        ? String(error.code)
        : "";

      return [
        "unavailable",
        "deadline-exceeded",
        "network-request-failed",
        "auth/network-request-failed",
      ].includes(code);
    }

    function setCachedProfile(
      cachedProfile: AppUser,
      offline: boolean
    ) {
      setProfile(cachedProfile);
      setProfileStatus("ready");
      setIsOfflineSession(offline);

      // This is UI-level role information.
      // It is NOT proof of current server authorization.
    }

    async function refreshRemoteProfile(
      firebaseUser: FirebaseUser,
      version: number
    ) {
      if (!navigator.onLine || !isCurrentVersion(version)) {
        return;
      }

      try {
        // Refresh Firebase custom claims.
        const tokenResult = await getIdTokenResult(
          firebaseUser,
          true
        );

        if (!isCurrentVersion(version)) return;

        const adminClaim = tokenResult.claims.admin === true;

        // Load the latest Firestore profile.
        const remoteProfile = await ensureUserProfile({
          uid: firebaseUser.uid,
          email: firebaseUser.email,
          displayName: firebaseUser.displayName,
        });

        if (!isCurrentVersion(version)) return;

        if (
          "isActive" in remoteProfile &&
          remoteProfile.isActive !== true
        ) {
          setProfile(null);
          setProfileStatus("error");
          setProfileError("This account is inactive.");
          setIsAdminVerified(false);
          return;
        }

        // Update local profile cache.
        await cacheUserProfile(remoteProfile);

        if (!isCurrentVersion(version)) return;

        setProfile(remoteProfile);
        setProfileStatus("ready");
        setProfileError(null);
        setIsOfflineSession(false);

        setIsAdminVerified(
          adminClaim && remoteProfile.role === "admin"
        );

      } catch (remoteError) {
        if (!isCurrentVersion(version)) return;

        console.error(
          "Unable to refresh remote user profile:",
          remoteError
        );

        // Never use stale cache as a fallback for
        // an explicit authorization or account error.
        if (isNetworkError(remoteError)) {
          setIsOfflineSession(true);
          setIsAdminVerified(false);
          return;
        }

        setProfileStatus("error");
        setProfileError(
          "Unable to verify your account profile. Please reconnect."
        );

        setIsAdminVerified(false);
      }
    }

    async function handleAuthChange(
      firebaseUser: FirebaseUser | null
    ) {
      const version = ++authChangeVersion;

      activeUser = firebaseUser;

      setUser(firebaseUser);
      setError(null);
      setProfileError(null);
      setIsAdminVerified(false);

      if (!firebaseUser) {
        setProfile(null);
        setProfileStatus("not-loaded");
        setIsOfflineSession(false);
        setStatus("unauthenticated");
        return;
      }

      // Firebase has restored an authenticated user.
      setStatus("authenticated");
      setProfile(null);
      setProfileStatus("loading");

      try {
        // Always attempt local profile restoration first.
        const cachedProfile = await getCachedUserProfile(
          firebaseUser.uid
        );

        if (!isCurrentVersion(version)) return;

        if (cachedProfile) {
          setCachedProfile(
            cachedProfile,
            !navigator.onLine
          );
        }

        // No network connection: use local profile.
        if (!navigator.onLine) {
          if (!cachedProfile) {
            setProfile(null);
            setProfileStatus("error");
            setProfileError(
              "No cached profile is available. Connect to the internet and sign in again."
            );
          }

          return;
        }

        // Online: refresh claims and profile.
        void refreshRemoteProfile(firebaseUser, version);

      } catch (cacheError) {
        if (!isCurrentVersion(version)) return;

        console.error("Local profile loading failed:", cacheError);

        if (!navigator.onLine) {
          setProfileStatus("error");
          setProfileError(
            "Unable to load your local profile."
          );
          return;
        }

        // Try retrieving the remote profile.
        void refreshRemoteProfile(firebaseUser, version);
      }
    }

    function handleOnline() {
      setIsOnline(true);

      if (activeUser) {
        const version = authChangeVersion;

        void refreshRemoteProfile(activeUser, version);
      }
    }

    function handleOffline() {
      setIsOnline(false);
      setIsAdminVerified(false);
      setIsOfflineSession(true);
    }

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    async function subscribeToAuthChanges() {
      try {
        const auth = await initializeFirebaseAuth();

        if (!isMounted) return;

        unsubscribe = onIdTokenChanged(
          auth,
          (firebaseUser) => {
            void handleAuthChange(firebaseUser);
          },
          (authError) => {
            if (!isMounted) return;

            authChangeVersion++;
            activeUser = null;

            setUser(null);
            setProfile(null);
            setIsAdminVerified(false);
            setIsOfflineSession(false);

            setStatus("error");
            setProfileStatus("not-loaded");

            setError(getAuthErrorMessage(authError));
          }
        );

      } catch (authError) {
        console.error(authError);
        if (!isMounted) return;

        setUser(null);
        setProfile(null);

        setStatus("error");
        setProfileStatus("not-loaded");

        setError(getAuthErrorMessage(authError));
      }
    }

    void subscribeToAuthChanges();

    return () => {
      isMounted = false;
      authChangeVersion++;

      unsubscribe?.();

      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const isAdmin = profile?.role === "admin";

  const value: AuthContextValue = {
    user,
    profile,

    status,
    profileStatus,

    isLoading: status === "loading",
    isAuthenticated: status === "authenticated",

    isAdmin,
    isAdminVerified,

    isOnline,
    isOffline: !isOnline,
    isOfflineSession,

    error,
    profileError,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error(
      "useAuth must be used inside an AuthProvider."
    );
  }

  return context;
}
