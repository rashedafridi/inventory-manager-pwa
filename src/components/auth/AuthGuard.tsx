
"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

import { useAuth } from "@/contexts/AuthContext";
import AppNavigation from "@/components/navigation/AppNavigation";

interface AuthGuardProps {
  children: React.ReactNode;
}

// Routes accessible without authentication.
const publicRoutes = [
  "/auth/login",
  "/register",
  "/auth/forgot-password",
  "/scan-test"
];

function isPublicRoute(pathname: string): boolean {
  return publicRoutes.some(
    (route) =>
      pathname === route ||
      pathname.startsWith(`${route}/`)
  );
}

export default function AuthGuard({
  children,
}: AuthGuardProps) {
  const { status,
    profileStatus,
    profileError,
    error, } = useAuth();

  const pathname = usePathname();
  const router = useRouter();

  const isPublic = isPublicRoute(pathname);

  useEffect(() => {
    if (status === "unauthenticated" && !isPublic) {
      const redirectTo = encodeURIComponent(pathname);

      router.replace(`/auth/login?redirectTo=${redirectTo}`);
    }
  }, [status, isPublic, pathname, router]);

  // Wait until Firebase has restored the session.
  if (status === "loading") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
        <div
          className="w-full max-w-sm rounded-[var(--radius-card)] border border-border bg-card p-6 text-center shadow-[var(--shadow-card)]"
          role="status"
          aria-live="polite"
        >
          <div className="mx-auto mb-4 size-8 animate-spin rounded-full border-4 border-muted border-t-primary" />

          <p className="text-sm font-medium">
            Checking your session...
          </p>

          <p className="mt-2 text-sm text-muted-foreground">
            Please wait.
          </p>
        </div>
      </main>
    );
  }

  // Do not silently render protected content after an auth error.
  if (status === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
        <div className="w-full max-w-md rounded-[var(--radius-card)] border border-border bg-card p-6 shadow-[var(--shadow-card)]">
          <h1 className="text-lg font-semibold">
            Authentication unavailable
          </h1>

          <p className="mt-2 text-sm text-muted-foreground">
            {error ?? "We could not verify your session."}
          </p>

          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 rounded-[var(--radius-control)] bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Try again
          </button>
        </div>
      </main>
    );
  }

  // Public pages do not require authentication.
  if (isPublic) {
    return <>{children}</>;
  }

  // Prevent protected content from flashing before redirect.
  if (status === "unauthenticated") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background text-foreground">
        <p className="text-sm text-muted-foreground" role="status">
          Redirecting to sign in...
        </p>
      </main>
    );
  }

  if (!isPublic && status === "authenticated") {
  if (profileStatus === "loading") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
        <p className="text-sm text-muted-foreground" role="status">
          Loading your account...
        </p>
      </main>
    );
  }

  if (profileStatus === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
        <section className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-sm">
          <h1 className="text-lg font-semibold">
            Unable to load your account
          </h1>

          <p className="mt-2 text-sm text-muted-foreground">
            {profileError ?? "Please try again."}
          </p>

          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            Try again
          </button>
        </section>
      </main>
    );
  }
}

  if (isPublic) return <>{children}</>;

  return (
    <div className="app-shell">
      {status === "authenticated" && profileStatus === "ready" && <AppNavigation />}
      <div className="app-content">{children}</div>
    </div>
  );
}


// if (!isPublic && status === "authenticated") {
//   if (profileStatus === "loading") {
//     return (
//       <main className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
//         <p className="text-sm text-muted-foreground" role="status">
//           Loading your account...
//         </p>
//       </main>
//     );
//   }

//   if (profileStatus === "error") {
//     return (
//       <main className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
//         <section className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-sm">
//           <h1 className="text-lg font-semibold">
//             Unable to load your account
//           </h1>

//           <p className="mt-2 text-sm text-muted-foreground">
//             {profileError ?? "Please try again."}
//           </p>

//           <button
//             type="button"
//             onClick={() => window.location.reload()}
//             className="mt-5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
//           >
//             Try again
//           </button>
//         </section>
//       </main>
//     );
//   }
// }