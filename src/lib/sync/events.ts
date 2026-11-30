const QUEUE_CHANGED_EVENT = "inventory-sync-queue-changed";
let queueChannel: BroadcastChannel | null = null;

function getQueueChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (!queueChannel) queueChannel = new BroadcastChannel("inventory-sync");
  return queueChannel;
}

export function notifySyncQueueChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(QUEUE_CHANGED_EVENT));
  getQueueChannel()?.postMessage({ type: "queue-changed", at: Date.now() });
}

export function subscribeToQueueChanges(callback: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const listener = () => callback();
  window.addEventListener(QUEUE_CHANGED_EVENT, listener);
  const channel = getQueueChannel();
  const messageListener = (event: MessageEvent<{ type?: string }>) => {
    if (event.data?.type === "queue-changed") callback();
  };
  channel?.addEventListener("message", messageListener);
  return () => {
    window.removeEventListener(QUEUE_CHANGED_EVENT, listener);
    channel?.removeEventListener("message", messageListener);
  };
}
