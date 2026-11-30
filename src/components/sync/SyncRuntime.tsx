"use client";

import { useEffect } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useConnectionStatus } from "@/hooks/useConnectionStatus";
import { resumeSynchronization, runSyncEngine } from "@/lib/sync/engine";
import { getNextRetryAt, getPendingOperations } from "@/lib/sync/queue";
import { subscribeToQueueChanges } from "@/lib/sync/events";

const BACKGROUND_SYNC_TAG = "inventory-manager-sync";

type BackgroundSyncRegistration = ServiceWorkerRegistration & {
  sync?: { register: (tag: string) => Promise<void> };
};

/** Binds the shared sync engine to app/auth/network/queue lifecycle events. */
export default function SyncRuntime() {
  const { user, status, profileStatus } = useAuth();
  const online = useConnectionStatus();

  useEffect(() => {
    if (status !== "authenticated" || profileStatus !== "ready" || !user) return;
    let disposed = false;
    let scheduled: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const registerBackgroundSync = async () => {
      if (disposed || !("serviceWorker" in navigator)) return;
      try {
        const eligible = await getPendingOperations(1, user.uid);
        if (!eligible.length || disposed) return;
        const registration = await navigator.serviceWorker.ready as BackgroundSyncRegistration;
        await registration.sync?.register(BACKGROUND_SYNC_TAG);
      } catch {
        // Background Sync is optional. Startup/online/manual triggers remain authoritative.
      }
    };

    const trigger = () => {
      if (!online || disposed) return;
      resumeSynchronization();
      void runSyncEngine(user.uid).catch(() => undefined).finally(() => {
        void scheduleNextCycle();
      });
    };

    const scheduleNextCycle = async () => {
      if (disposed) return;
      const eligible = await getPendingOperations(100, user.uid).catch(() => []);
      if (eligible.length > 0) {
        void registerBackgroundSync();
        if (online) trigger();
        return;
      }
      if (!online) return;
      const nextRetryAt = await getNextRetryAt(user.uid).catch(() => null);
      if (nextRetryAt && !disposed) {
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = setTimeout(trigger, Math.max(1_000, nextRetryAt - Date.now()));
      }
    };

    const schedule = () => {
      if (scheduled) clearTimeout(scheduled);
      scheduled = setTimeout(() => {
        void registerBackgroundSync();
        trigger();
      }, 400);
    };

    const onServiceWorkerMessage = (event: MessageEvent<{ type?: string; requestId?: string }>) => {
      if (event.data?.type !== "PWA_BACKGROUND_SYNC_REQUEST" || !event.data.requestId) return;
      const requestId = event.data.requestId;
      const respond = (success: boolean) => {
        navigator.serviceWorker.controller?.postMessage({ type: "PWA_BACKGROUND_SYNC_RESULT", requestId, success });
      };
      void runSyncEngine(user.uid)
        .then((result) => respond(!result.authenticationRequired))
        .catch(() => respond(false));
    };

    trigger(); // Application startup and successful authentication.
    void registerBackgroundSync();
    navigator.serviceWorker?.addEventListener("message", onServiceWorkerMessage);
    const unsubscribeQueue = subscribeToQueueChanges(schedule);

    return () => {
      disposed = true;
      if (scheduled) clearTimeout(scheduled);
      if (retryTimer) clearTimeout(retryTimer);
      navigator.serviceWorker?.removeEventListener("message", onServiceWorkerMessage);
      unsubscribeQueue();
    };
  }, [user, status, profileStatus, online]);

  return null;
}
