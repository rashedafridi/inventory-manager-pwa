import type { SyncQueueItem } from "../../../types/inventory";
import { initializeFirebaseAuth } from "@/lib/firebase/client";
import type { QueueOperationHandler } from "./processor";
import { syncOperation } from "@/services/sync/sync-operation.service";

export class SyncTransportError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly conflictKind?: string,
    readonly details?: Record<string, unknown>,
    readonly status?: number,
  ) {
    super(message);
    this.name = "SyncTransportError";
  }
}

async function getAccessToken(): Promise<string> {
  const auth = await initializeFirebaseAuth();
  const user = auth.currentUser;
  if (!user) throw new SyncTransportError("Sign in to synchronize pending changes.", "unauthenticated", undefined, undefined, 401);
  return user.getIdToken();
}

export class FirestoreQueueAdapter implements QueueOperationHandler {
  constructor(private readonly endpoint = "/api/sync/operation") {}

  async execute(operation: SyncQueueItem) {
    const token = await getAccessToken();
    let response: Response;
    try {
      // response = await fetch(this.endpoint, {
      //   method: "POST",
      //   headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      //   body: JSON.stringify({ operation }),
      // });
     response = await syncOperation( operation )
     console.log('response :>> ', response);
    } catch (error) {
      throw new SyncTransportError(error instanceof Error ? error.message : "Network request failed.", "network-error");
    }
     console.log('body :>> ', "body");
    // const body: unknown = await response.json().catch(() => ({}));
    // console.log('body :>> ', body);
    // if (!response.ok) {
    //   const payload = typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
    //   throw new SyncTransportError(
    //     typeof payload.error === "string" ? payload.error : `Synchronization failed with HTTP ${response.status}.`,
    //     typeof payload.code === "string" ? payload.code : response.status >= 500 ? "unavailable" : "unknown",
    //     typeof payload.conflictKind === "string" ? payload.conflictKind : undefined,
    //     typeof payload.details === "object" && payload.details !== null ? payload.details as Record<string, unknown> : undefined,
    //     response.status,
    //   );
    // }
    // if (typeof body !== "object" || body === null || (body as Record<string, unknown>).confirmed !== true) {
    //   throw new SyncTransportError("The server did not confirm the synchronization operation.", "invalid-response");
    // }
    // const result = body as { confirmed: true; remoteId?: string };
    const result = response

    return { confirmed: true as const, remoteId: result.remoteId ?? operation.entityId };
  }
}
