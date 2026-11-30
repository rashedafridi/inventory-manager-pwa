"use client";

const listeners = new Set<() => void>();
let listening = false;

function getOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}

function notify(): void {
  for (const listener of listeners) listener();
}

function startListening(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
}

function stopListening(): void {
  if (!listening || typeof window === "undefined") return;
  listening = false;
  window.removeEventListener("online", notify);
  window.removeEventListener("offline", notify);
}

export function subscribeConnection(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) startListening();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopListening();
  };
}

export function getConnectionSnapshot(): boolean {
  return getOnline();
}

export function getServerConnectionSnapshot(): boolean {
  return true;
}
