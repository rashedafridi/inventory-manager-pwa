"use client";

import { useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import { retryFailedSyncOperations, runSyncEngine } from "@/src/lib/sync/engine";
import ThemeToggle from "@/components/theme-toggle";

function formatTime(value: number | null): string {
  if (!value) return "Never";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(value);
}

function formatConflictData(value: unknown): string {
  const serialized = JSON.stringify(value, null, 2) ?? "No additional data";
  return serialized.length > 4_000 ? `${serialized.slice(0, 4_000)}\n… truncated` : serialized;
}

export default function SyncStatus() {
  const { user, status, profileStatus } = useAuth();
  const sync = useSyncStatus();
  const [manualError, setManualError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);

  if (!user || status !== "authenticated" || profileStatus !== "ready") {
    if (!sync.online) {
      return (
        <div className="mx-auto my-2 w-[calc(100%-2rem)] max-w-7xl rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" role="status" aria-live="polite">
          Offline — changes saved on this device will sync when your connection returns.
        </div>
      );
    }
    return null;
  }

  const canSync = sync.online && !sync.syncing && !sync.authenticationRequired;
  const runManualSync = async () => {
    if (!canSync) return;
    setManualError(null);
    setSummary(null);
    try {
      const result = await runSyncEngine(user.uid);
      setSummary(`Sync complete: ${result.successful} succeeded, ${result.failed} failed, ${result.pending} pending, ${result.conflicts} unresolved conflicts.`);
    } catch (error) {
      setManualError(error instanceof Error ? error.message : "Synchronization failed.");
    }
  };

  const runRetry = async () => {
    if (!sync.online || sync.syncing) return;
    setManualError(null);
    setSummary(null);
    try {
      const result = await retryFailedSyncOperations(user.uid);
      setSummary(`Retry complete: ${result.successful} succeeded, ${result.failed} failed, ${result.pending} pending, ${result.conflicts} unresolved conflicts.`);
    } catch (error) {
      setManualError(error instanceof Error ? error.message : "Retry failed.");
    }
  };

  const needsAttention = sync.authenticationRequired || sync.queue.failed > 0 || sync.queue.conflicts > 0;
  const stateLabel = !sync.online ? "Offline" : sync.authenticationRequired ? "Authentication required" : sync.syncing ? "Synchronizing" : needsAttention ? "Attention needed" : sync.error ? "Sync failed" : sync.lastSuccessfulSyncAt ? "Online" : "Online · not synced";
  const stateClass = !sync.online || needsAttention ? "text-amber-700 dark:text-amber-300" : sync.syncing ? "text-blue-700 dark:text-blue-300" : "text-emerald-700 dark:text-emerald-300";
  const indicatorClass = !sync.online || needsAttention ? "bg-amber-500" : sync.syncing ? "animate-pulse bg-blue-500" : "bg-emerald-500";

  return (
    <section className="max-md:mt-[75px] md:mt-1 w-full my-1  rounded-xl border border-border bg-card px-4 py-3 text-card-foreground shadow-sm" aria-label="Synchronization status">
      <div className="mx-auto w-[calc(100%-2rem)] max-w-7xl ">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className={`inline-flex items-center gap-2 font-semibold ${stateClass}`}>
                <span className={`size-2 rounded-full ${indicatorClass}`} aria-hidden="true" />
                {stateLabel}
              </span>
              <span className="text-muted-foreground">{sync.queue.pending + sync.queue.processing} pending</span>
              <span className="text-muted-foreground">{sync.queue.failed} failed</span>
              <span className="text-muted-foreground">{sync.queue.conflicts} conflicts</span>
              <span className="text-muted-foreground">Last sync: {formatTime(sync.lastSuccessfulSyncAt)}</span>
            </div>
            {sync.syncing && sync.progress && (
              <div className="mt-2" aria-live="polite">
                <div className="mb-1 flex justify-between text-xs text-muted-foreground">
                  <span>Processing {sync.progress.processed} of {sync.progress.total}</span>
                  <span>{sync.progress.total ? Math.round(sync.progress.processed / sync.progress.total * 100) : 0}%</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={sync.progress.total} aria-valuenow={sync.progress.processed}>
                  <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${sync.progress.total ? Math.min(100, sync.progress.processed / sync.progress.total * 100) : 0}%` }} />
                </div>
              </div>
            )}
            {sync.authenticationRequired && <p className="mt-1 text-sm text-amber-700 dark:text-amber-300">Your session needs to be refreshed. Sign in again to resume synchronization.</p>}
            {!sync.online && <p className="mt-1 text-sm text-muted-foreground">Your browser reports no network connection. Changes remain saved locally and synchronization will resume when you reconnect.</p>}
            {sync.online && !sync.syncing && !sync.lastSuccessfulSyncAt && !sync.error && <p className="mt-1 text-sm text-muted-foreground">Network is available; cloud connectivity has not yet been confirmed by a successful sync.</p>}
            {sync.error && !sync.authenticationRequired && <p className="mt-1 text-sm text-destructive">{sync.error}</p>}
            {sync.queue.failedItems.map((item) => (
              <p key={item.id} className="mt-1 text-sm text-amber-700 dark:text-amber-300">
                {item.failureKind === "temporary" ? (item.nextRetryAt ? "Temporary error; retry scheduled" : "Automatic retries exhausted") : item.failureKind === "permission" || item.failureKind === "validation" || item.failureKind === "conflict" ? "Needs attention" : item.failureKind === "authentication" ? "Authentication required" : "Synchronization error"}: {item.lastError ?? "The operation failed."}
              </p>
            ))}
            {manualError && <p className="mt-1 text-sm text-destructive">{manualError}</p>}
            {summary && <p className="mt-1 text-sm text-muted-foreground" role="status">{summary}</p>}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {sync.queue.failed > 0 && <button type="button" onClick={runRetry} disabled={!sync.online || sync.syncing || sync.authenticationRequired} className="rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">Retry failed ({sync.queue.failed})</button>}
            <button type="button" onClick={runManualSync} disabled={!canSync} className="inline-flex shrink-0 items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50" aria-describedby="sync-action-help">
              {sync.syncing ? "Syncing…" : "Sync now"}
            </button>
            <ThemeToggle onlyIcon={true} />
          </div>
        </div>
        {sync.queue.conflictItems.length > 0 && (
          <div className="mt-3 border-t border-border pt-3" aria-label="Unresolved synchronization conflicts">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">Needs review</h3>
            <ul className="mt-2 space-y-1.5">
              {sync.queue.conflictItems.map((conflict) => (
                <li key={conflict.id} className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">{conflict.kind.replaceAll("_", " ")}: </span>{conflict.message}
                  <details className="mt-1 text-xs">
                    <summary className="cursor-pointer font-medium text-primary">Review local and cloud data</summary>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <div><p className="mb-1 font-semibold">Local operation</p><pre className="max-h-40 overflow-auto rounded bg-muted p-2">{formatConflictData(conflict.localData)}</pre></div>
                      <div><p className="mb-1 font-semibold">Cloud state</p><pre className="max-h-40 overflow-auto rounded bg-muted p-2">{formatConflictData(conflict.remoteData)}</pre></div>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p id="sync-action-help" className="sr-only">Manually synchronize locally queued operations with the cloud.</p>

      </div>
    </section>
  );
}
