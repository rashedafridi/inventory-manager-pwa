"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { AuthError, logout } from "@/lib/firebase/auth";

interface LogoutButtonProps {
  className?: string;
  children?: React.ReactNode;
}

export default function LogoutButton({
  className,
  children = "Sign out",
}: LogoutButtonProps) {
  const router = useRouter();

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleLogout() {
    if (isLoading) return;

    setIsLoading(true);
    setError("");

    try {
      // Deactivate this browser's FCM registration before ending the session.
      // A token cleanup failure must never prevent the user from signing out.
      try {
        const { deactivateCurrentDeviceToken } = await import("@/lib/firebase/messaging");
        await deactivateCurrentDeviceToken();
      } catch (notificationError) {
        console.warn("Unable to deactivate this device notification token during sign-out.", notificationError);
      }
      await logout();

      router.replace("/auth/login");
      router.refresh();
    } catch (err) {
      setError(
        err instanceof AuthError
          ? err.message
          : "Unable to sign out. Please try again."
      );
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={handleLogout}
        disabled={isLoading}
        className={
          className ??
          "rounded-lg px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-60 dark:text-gray-200 dark:hover:bg-gray-800"
        }
      >
        {isLoading ? "Signing out..." : children}
      </button>

      {error && (
        <p
          role="alert"
          aria-live="polite"
          className="mt-2 text-sm text-red-600 dark:text-red-400"
        >
          {error}
        </p>
      )}
    </div>
  );
}


// example

{/* <LogoutButton className="rounded-lg bg-red-600 px-4 py-2 text-sm text-white hover:bg-red-700 disabled:opacity-60">
  Logout
</LogoutButton>

import LogoutButton from "@/components/auth/LogoutButton";

export default function DashboardHeader() {
  return (
    <header className="flex items-center justify-between p-4">
      <h1 className="text-lg font-semibold">
        Inventory Dashboard
      </h1>

      <LogoutButton />
    </header>
  );
} */}