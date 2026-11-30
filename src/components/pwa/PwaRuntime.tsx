"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getServerSyncStatusSnapshot, getSyncStatusSnapshot, subscribeSyncStatus } from "@/lib/sync/status-store";

export default function PwaRuntime() {
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const reloadAfterControllerChange = useRef(false);
  const sync = useSyncExternalStore(subscribeSyncStatus, getSyncStatusSnapshot, getServerSyncStatusSnapshot);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;

    let active = true;
    const onControllerChange = () => {
      if (!reloadAfterControllerChange.current) return;
      reloadAfterControllerChange.current = false;
      window.location.reload();
    };

    const watchInstallingWorker = (worker: ServiceWorker | null) => {
      if (!worker) return;
      worker.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller && active) {
          setWaitingWorker(worker);
          setUpdateAvailable(true);
        } else if (worker.state === "redundant" && active) {
          setWaitingWorker(null);
          setApplyingUpdate(false);
          reloadAfterControllerChange.current = false;
        }
      });
    };

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    void navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((result) => {
        if (!active) return;
        setRegistration(result);
        if (result.waiting && navigator.serviceWorker.controller) {
          setWaitingWorker(result.waiting);
          setUpdateAvailable(true);
        }
        result.addEventListener("updatefound", () => watchInstallingWorker(result.installing));
        void result.update().catch(() => undefined);
      })
      .catch((error: unknown) => {
        console.warn("Inventory Manager service worker registration failed:", error);
      });

    return () => {
      active = false;
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  const applyUpdate = () => {
    const worker = waitingWorker ?? registration?.waiting;
    if (!worker || sync.syncing) return;
    setApplyingUpdate(true);
    reloadAfterControllerChange.current = true;
    worker.postMessage({ type: "SKIP_WAITING" });
  };

  if (!updateAvailable) return null;

  return (
    <aside className="mx-auto my-2 flex w-[calc(100%-2rem)] max-w-7xl flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100 sm:flex-row sm:items-center sm:justify-between" aria-live="polite">
      <div>
        <p className="font-semibold">An application update is ready.</p>
        <p className="mt-0.5">Apply it when you are ready. Locally saved inventory and queued changes remain in this browser.</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <button type="button" onClick={() => setUpdateAvailable(false)} className="rounded-lg border border-current/25 px-3 py-2 font-medium">Later</button>
        <button type="button" onClick={applyUpdate} disabled={applyingUpdate || sync.syncing} className="rounded-lg bg-amber-600 px-3 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
          {applyingUpdate ? "Updating…" : sync.syncing ? "Wait for sync" : "Update app"}
        </button>
      </div>
    </aside>
  );
}
