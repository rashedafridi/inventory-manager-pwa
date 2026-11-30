
"use client";

import { useAuth } from "@/contexts/AuthContext";

export default function AuthStatus() {
  const { user, status, error } = useAuth();

  const statusStyles = {
    loading: "bg-muted text-muted-foreground",
    authenticated: "bg-success/10 text-success",
    unauthenticated: "bg-muted text-muted-foreground",
    error: "bg-danger text-danger-foreground",
  };

  const statusLabels = {
    loading: "Checking session...",
    authenticated: "Authenticated",
    unauthenticated: "Not signed in",
    error: "Authentication error",
  };

  return (
    <section
      aria-live="polite"
      className="rounded-[var(--radius-card)] border border-border bg-card p-4 text-card-foreground shadow-[var(--shadow-card)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">
          Authentication status
        </h2>

        <span
          className={`rounded-[var(--radius-control)] px-3 py-1 text-xs font-medium ${statusStyles[status]}`}
        >
          {statusLabels[status]}
        </span>
      </div>

      {status === "authenticated" && user && (
        <p className="mt-3 text-sm text-muted-foreground">
          Signed in as{" "}
          <span className="font-medium text-card-foreground">
            {user.email ?? user.uid}
          </span>
        </p>
      )}

      {status === "error" && error && (
        <p className="mt-3 text-sm text-danger" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

// example 
// You can temporarily render it on your dashboard:
import AuthStatus from "@/components/auth/AuthStatus";

// export default function DashboardPage() {
//   return (
//     <main className="space-y-4 p-4">
//       <h1 className="text-2xl font-semibold text-foreground">
//         Dashboard
//       </h1>

//       <AuthStatus />
//     </main>
//   );
// }