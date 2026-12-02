"use client";

import { useEffect } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { getMessagingSupport, requestAndRegisterDeviceToken, subscribeToForegroundMessages } from "@/lib/firebase/messaging";

export default function NotificationRuntime() {
  const { user, profile } = useAuth();

  useEffect(() => {
    if (!user || !profile?.notificationPreferences?.pushEnabled || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    let active = true;
    void getMessagingSupport().then(async (support) => {
      const registration = await navigator.serviceWorker.getRegistration("/");
      if (active && support.supported && registration?.active) return requestAndRegisterDeviceToken(process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ?? "");
      return undefined;
    }).catch((error: unknown) => console.warn("FCM token refresh failed:", error instanceof Error ? error.message : "unknown"));
    return () => { active = false; };
  }, [user?.uid, profile?.notificationPreferences?.pushEnabled]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void subscribeToForegroundMessages((payload) => {
      if (!active) return;
      const data = payload.data ?? {};
      const title = typeof data.title === "string" ? data.title.slice(0, 120) : "Inventory Manager";
      const body = typeof data.body === "string" ? data.body.slice(0, 240) : "You have a new notification.";
      window.dispatchEvent(new CustomEvent("inventory:notification", { detail: { title, body } }));
    }).then((stop) => { unsubscribe = stop; }).catch(() => undefined);
    return () => { active = false; unsubscribe?.(); };
  }, [user?.uid]);

  return null;
}
