"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useNotifications } from "@/hooks/useNotifications";
import { getMessagingSupport, requestAndRegisterDeviceToken } from "@/lib/firebase/messaging";
import type { NotificationPreferences } from "@/types/inventory";
import {
  getNotificationPreferences,
  updateNotificationPreferences,
} from "@/lib/firebase/notifications/preferences";

const DEFAULT_PREFERENCES: NotificationPreferences = { pushEnabled: false, emailEnabled: false, expiryReminderDays: [30, 7, 1, 0, -1] };
const INTERVALS = [{ value: 30, label: "30 days before" }, { value: 7, label: "7 days before" }, { value: 1, label: "1 day before" }, { value: 0, label: "On expiry date" }, { value: -1, label: "After expiry" }];

async function authenticatedFetch(url: string, init: RequestInit = {}) {
  const { getFirebaseAuth } = await import("@/lib/firebase/client");
  const user = getFirebaseAuth().currentUser;
  if (!user) throw new Error("Sign in to manage notification preferences.");
  const token = await user.getIdToken();
  const response = await fetch(url, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? "Notification request failed.");
  }
  return response.json() as Promise<{ preferences?: NotificationPreferences }>;
}

export default function NotificationCenter() {
  const { user } = useAuth();
  const history = useNotifications(user?.uid);
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES);
  const [support, setSupport] = useState<{ supported: boolean; reason?: string }>({ supported: false, reason: "Checking browser support…" });
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [foregroundAlert, setForegroundAlert] = useState("");

  useEffect(() => {
    let active = true;
    void getMessagingSupport().then((result) => { if (active) setSupport(result); });
    if (typeof Notification !== "undefined") setPermission(Notification.permission);

    // void authenticatedFetch("/api/notifications/preferences").then((result) => { if (active && result.preferences) setPreferences(result.preferences); }).catch((error: unknown) => { if (active) setMessage(error instanceof Error ? error.message : "Unable to load preferences."); });

    // Load preferences
    const preferences = getNotificationPreferences().then((preferences) => { if (active && preferences) setPreferences(preferences); }).catch((error: unknown) => { if (active) setMessage(error instanceof Error ? error.message : "Unable to load preferences."); });


    return () => { active = false; };
  }, []);

  useEffect(() => {
    const onNotification = (event: Event) => {
      const detail = (event as CustomEvent<{ title: string; body: string }>).detail;
      if (!detail || typeof detail.title !== "string" || typeof detail.body !== "string") return;
      setForegroundAlert(`${detail.title}: ${detail.body}`);
      void history.refresh();
    };
    window.addEventListener("inventory:notification", onNotification);
    return () => window.removeEventListener("inventory:notification", onNotification);
  }, [history.refresh]);

  const savePreferences = useCallback(async (next: NotificationPreferences) => {
    setBusy(true); setMessage("");
    try {
      // const result = await authenticatedFetch("/api/notifications/preferences", { method: "PATCH", body: JSON.stringify(next) });
      // Save preferences
      const result = await updateNotificationPreferences(next);

      setPreferences(result ?? next); setMessage("Notification preferences saved.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to save preferences."); }
    finally { setBusy(false); }
  }, []);

  const enablePush = async () => {
    if (!support.supported) { setMessage(support.reason ?? "Push notifications are unavailable."); return; }
    if (permission === "denied") { setMessage("Notifications are blocked. Use your browser's site settings (usually the icon beside the address bar) to allow notifications, then return here."); return; }
    setBusy(true); 
    setMessage("");
    try {
      await requestAndRegisterDeviceToken(process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ?? "");
      setPermission("granted");
      await savePreferences({ ...preferences, pushEnabled: true });
    } catch (error) {
      if (typeof Notification !== "undefined") setPermission(Notification.permission);
      setMessage(error instanceof Error ? error.message : "Unable to enable push notifications.");
    } finally { setBusy(false); }
  };

  const toggleInterval = (value: number) => {
    const next = preferences.expiryReminderDays.includes(value)
      ? preferences.expiryReminderDays.filter((day) => day !== value)
      : [...preferences.expiryReminderDays, value];
    setPreferences((current) => ({ ...current, expiryReminderDays: next }));
  };

  const notificationRows = useMemo(() => history.items, [history.items]);

  return <main className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8">
    <header><p className="text-sm font-medium text-amber-600">Inventory Manager</p><h1 className="mt-1 text-2xl font-bold">Notifications</h1><p className="mt-1 text-sm text-muted-foreground">Expiry alerts and notification preferences.</p></header>
    {message && <p role="status" className="rounded-lg border border-border bg-muted/40 p-3 text-sm">{message}</p>}
    {foregroundAlert && <div role="status" className="flex items-start justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><span>{foregroundAlert}</span><button type="button" onClick={() => setForegroundAlert("")} aria-label="Dismiss notification">×</button></div>}

    <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <h2 className="font-semibold">Delivery preferences</h2>
      <p className="mt-1 text-sm text-muted-foreground">Notifications are optional. Choose which channels and expiry intervals you want to receive.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border p-4">
          <div className="flex items-center justify-between gap-3"><div><h3 className="font-medium">Push notifications</h3><p className="text-xs text-muted-foreground">This browser and device</p></div><span className="text-xs text-muted-foreground">{permission}</span></div>
          <p className="mt-2 text-sm text-muted-foreground">{support.supported ? "Receive alerts when Inventory Manager is not open." : support.reason}</p>
          {preferences.pushEnabled ? <button type="button" disabled={busy} onClick={() => void savePreferences({ ...preferences, pushEnabled: false })} className="mt-3 rounded-lg border border-border px-3 py-2 text-sm font-medium disabled:opacity-50">
            Turn off push alerts
          </button> :
            <button type="button" disabled={busy || !support.supported} onClick={enablePush} className="mt-3 rounded-lg bg-amber-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
              Enable push on this device
            </button>}
          {permission === "denied" && <p className="mt-2 text-xs text-amber-700">Permission is blocked by your browser. Change it in site settings.</p>}
        </div>
        <div className="rounded-xl border border-border p-4"><div><h3 className="font-medium">Email notifications</h3><p className="text-xs text-muted-foreground">Sent to your account email</p></div><label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={preferences.emailEnabled} disabled={busy} onChange={(event) => void savePreferences({ ...preferences, emailEnabled: event.target.checked })} /> Enable expiry emails</label></div>
      </div>
      <div className="mt-5"><h3 className="text-sm font-semibold">Expiry reminder intervals</h3><div className="mt-2 flex flex-wrap gap-3">{INTERVALS.map((interval) => <label key={interval.value} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={preferences.expiryReminderDays.includes(interval.value)} disabled={busy} onChange={() => toggleInterval(interval.value)} />{interval.label}</label>)}</div><button type="button" disabled={busy} onClick={() => void savePreferences(preferences)} className="mt-4 rounded-lg border border-border px-3 py-2 text-sm font-medium disabled:opacity-50">Save reminder settings</button></div>
    </section>

    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-center justify-between border-b border-border p-5"><div><h2 className="font-semibold">Notification history</h2><p className="mt-1 text-xs text-muted-foreground">{history.unreadCount} unread</p></div><button type="button" onClick={() => void history.refresh()} className="text-sm font-medium text-amber-700">Refresh</button></div>
      {history.loading ? <p className="p-8 text-center text-sm text-muted-foreground">Loading notifications…</p> : history.error ? <p role="alert" className="p-6 text-sm text-red-600">{history.error}</p> : notificationRows.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">No notifications yet. Expiry alerts will appear here when an enabled reminder is due.</p> : <ul className="divide-y divide-border">{notificationRows.map((item) => <li key={item.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{item.title}</span>{item.status === "unread" && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Unread</span>}</div><p className="mt-1 text-sm text-muted-foreground">{item.message}</p>{item.expiryDate && <p className="mt-1 text-xs text-muted-foreground">Expiry: {item.expiryDate}</p>}<p className="mt-1 text-xs text-muted-foreground">{new Date(typeof item.createdAt === "number" ? item.createdAt : (item.createdAt as unknown as { toMillis?: () => number }).toMillis?.() ?? 0).toLocaleString()}</p></div><div className="flex shrink-0 gap-3">{item.relatedProductId && <Link href={`/products/?=${encodeURIComponent(item.relatedProductId)}`} className="text-sm font-medium text-amber-700">View product</Link>}{item.status === "unread" && <button type="button" onClick={() => void history.markRead(item.id)} className="text-sm text-muted-foreground underline">Mark read</button>}</div></li>)}</ul>}
      {history.hasMore && <div className="border-t border-border p-4 text-center"><button type="button" disabled={history.loadingMore} onClick={() => void history.loadMore()} className="rounded-lg border border-border px-4 py-2 text-sm font-medium">{history.loadingMore ? "Loading…" : "Load more"}</button></div>}
    </section>
  </main>;
}
