"use client";

import { useSyncExternalStore } from "react";
import { getConnectionSnapshot, getServerConnectionSnapshot, subscribeConnection } from "@/lib/pwa/connection-store";

/** Browser-reported connectivity; it does not guarantee that Firebase is reachable. */
export function useConnectionStatus(): boolean {
  return useSyncExternalStore(subscribeConnection, getConnectionSnapshot, getServerConnectionSnapshot);
}
