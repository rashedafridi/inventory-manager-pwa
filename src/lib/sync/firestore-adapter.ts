import type { SyncQueueItem } from "@/typesAndConst/inventory";;
import { initializeFirebaseAuth } from "@/lib/firebase/client";
import type { QueueOperationHandler } from "./processor";
import { syncOperation } from "@/services/sync/sync-operation.service";
import { log } from "@/utils/log";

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
     response = await syncOperation( operation )
     log.log('response :>> ', response);
    } catch (error) {
      throw new SyncTransportError(error instanceof Error ? error.message : "Network request failed.", "network-error");
    }
     log.log('body :>> ', "body");
   
    const result = response

    return { confirmed: true as const, remoteId: result.remoteId ?? operation.entityId };
  }
}
