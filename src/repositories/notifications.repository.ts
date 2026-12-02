import {
  collection,
  doc,
  getCountFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
  type DocumentData,
} from "firebase/firestore";
import { getDb } from "@/lib/firebase/client";
import { COLLECTIONS } from "@/typesAndConst/firestore-schema";
import type { Notification } from "@/typesAndConst/inventory";

export interface NotificationPage {
  items: Notification[];
  cursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export async function getUserNotificationPage(
  userId: string,
  pageSize = 30,
  cursor?: QueryDocumentSnapshot<DocumentData> | null,
): Promise<NotificationPage> {
  const constraints = [where("userId", "==", userId), orderBy("createdAt", "desc"), ...(cursor ? [startAfter(cursor)] : []), limit(pageSize + 1)];
  const snapshot = await getDocs(query(collection(getDb(), COLLECTIONS.NOTIFICATIONS), ...constraints));
  const hasMore = snapshot.docs.length > pageSize;
  const docs = snapshot.docs.slice(0, pageSize);
  const toMillis = (value: unknown): number => {
    if (typeof value === "number") return value;
    if (value && typeof value === "object" && "toMillis" in value && typeof value.toMillis === "function") return value.toMillis();
    return 0;
  };
  return {
    items: docs.map((item) => {
      const data = item.data();
      return { ...data, id: item.id, createdAt: toMillis(data.createdAt), readAt: data.readAt ? toMillis(data.readAt) : null } as Notification;
    }),
    cursor: docs.length ? docs[docs.length - 1] : null,
    hasMore,
  };
}

export async function getUnreadNotificationCount(userId: string): Promise<number> {
  const snapshot = await getCountFromServer(query(
    collection(getDb(), COLLECTIONS.NOTIFICATIONS),
    where("userId", "==", userId),
    where("status", "==", "unread"),
  ));
  return snapshot.data().count;
}

export async function markNotificationAsRead(notificationId: string): Promise<void> {
  await updateDoc(doc(getDb(), COLLECTIONS.NOTIFICATIONS, notificationId), { status: "read", readAt: serverTimestamp() });
}

export async function markNotificationsAsRead(notificationIds: string[]): Promise<void> {
  await Promise.all(notificationIds.map((id) => markNotificationAsRead(id)));
}
