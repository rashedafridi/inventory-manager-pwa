"use client";

import { deleteToken, getMessaging, getToken, isSupported, onMessage, type MessagePayload, type Messaging } from "firebase/messaging";
import { getFirebaseApp, getFirebaseAuth } from "@/lib/firebase/client";
import {
  registerNotificationDevice,
  deactivateNotificationDevice,
} from "@/lib/firebase/notifications/devices";

export type MessagingSupport = { supported: boolean; reason?: string };

export async function getMessagingSupport(): Promise<MessagingSupport> {
  if (typeof window === "undefined") return { supported: false, reason: "Messaging is available only in a browser." };
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return { supported: false, reason: "This browser does not support web push notifications." };
  }
  if (!window.isSecureContext) return { supported: false, reason: "Push notifications require HTTPS or localhost." };
  try {
    return await isSupported() ? { supported: true } : { supported: false, reason: "Firebase Messaging is not supported in this browser." };
  } catch {
    return { supported: false, reason: "This browser cannot initialize Firebase Messaging." };
  }
}

export async function getBrowserMessaging(): Promise<Messaging> {
  const support = await getMessagingSupport();
  if (!support.supported) throw new Error(support.reason ?? "Messaging is unavailable.");
  return getMessaging(getFirebaseApp());
}

function getStableDeviceId(): string {
  const key = "inventory-manager-fcm-device-id";
  const existing = window.localStorage.getItem(key);
  if (existing && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(existing)) return existing;
  const value = crypto.randomUUID();
  window.localStorage.setItem(key, value);
  return value;
}

export async function requestAndRegisterDeviceToken(vapidKey: string): Promise<string> {
  if (!vapidKey) throw new Error("The Firebase Web Push VAPID public key is not configured.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error(permission === "denied" ? "Notifications are blocked in browser settings." : "Notification permission was not granted.");
  const existingRegistration = await navigator.serviceWorker.getRegistration("/");
  if (!existingRegistration) throw new Error("The application service worker is not active yet. Open the installed app in a production HTTPS session and try again.");
  const registration = await navigator.serviceWorker.ready;
  const messaging = await getBrowserMessaging();
   console.log('token recived :>> ', "token");
  const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
  console.log('token recived :>> ', token);
  if (!token) throw new Error("Firebase did not return a device token.");

  const user = getFirebaseAuth().currentUser;
  if (!user) throw new Error("Sign in before registering this device.");
  const idToken = await user.getIdToken();

  // const response = await fetch("/api/notifications/devices", {
  //   method: "POST",
  //   headers: { "content-type": "application/json", authorization: `Bearer ${idToken}` },
  //   body: JSON.stringify({ token, deviceId: getStableDeviceId() }),
  // });
  // if (!response.ok) {
  //   const result = await response.json().catch(() => ({})) as { error?: string };
  //   throw new Error(result.error ?? "Unable to register this device.");
  // }

  try {
    await registerNotificationDevice(token, getStableDeviceId());
  } catch (error) {
    const result = {error:error?.message || ""};
    throw new Error(result.error ?? "Unable to register this device.");
  }
  return token;
}

export async function deactivateCurrentDeviceToken(): Promise<void> {
  const support = await getMessagingSupport();
  if (!support.supported) return;
  const { getFirebaseAuth } = await import("@/lib/firebase/client");
  const user = getFirebaseAuth().currentUser;
  if (!user) return;
  const registration = await navigator.serviceWorker.getRegistration("/");
  if (!registration?.active) return;
  const messaging = await getBrowserMessaging();
  const token = await getToken(messaging, { vapidKey: process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ?? "", serviceWorkerRegistration: registration });
  if (!token) return;
  const idToken = await user.getIdToken();
  // await fetch("/api/notifications/devices", { method: "DELETE", headers: { "content-type": "application/json", authorization: `Bearer ${idToken}` }, body: JSON.stringify({ deviceId: getStableDeviceId() }) });
  // When disabling notifications or logging out:
  await deactivateNotificationDevice(getStableDeviceId());
  await deleteToken(messaging);
}

export async function subscribeToForegroundMessages(callback: (payload: MessagePayload) => void): Promise<() => void> {
  const messaging = await getBrowserMessaging();
  return onMessage(messaging, callback);
}
