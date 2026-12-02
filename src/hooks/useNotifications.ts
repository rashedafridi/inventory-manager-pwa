"use client";

import { useCallback, useEffect, useState } from "react";
import type { Notification } from "@/typesAndConst/inventory";
import { getUnreadNotificationCount, getUserNotificationPage, markNotificationAsRead, type NotificationPage } from "@/repositories/notifications.repository";

export function useNotifications(userId: string | undefined) {
  const [items, setItems] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [cursor, setCursor] = useState<NotificationPage["cursor"]>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!userId) { setItems([]); setUnreadCount(0); setLoading(false); return; }
    setLoading(true); setError(null);
    try {
      const [page, count] = await Promise.all([getUserNotificationPage(userId), getUnreadNotificationCount(userId)]);
      setItems(page.items); setCursor(page.cursor); setHasMore(page.hasMore); setUnreadCount(count);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load notifications."); }
    finally { setLoading(false); }
  }, [userId]);

  useEffect(() => { void refresh(); }, [refresh]);

  const loadMore = useCallback(async () => {
    if (!userId || !cursor || !hasMore || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await getUserNotificationPage(userId, 30, cursor);
      setItems((previous) => [...previous, ...page.items]); setCursor(page.cursor); setHasMore(page.hasMore);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load more notifications."); }
    finally { setLoadingMore(false); }
  }, [userId, cursor, hasMore, loadingMore]);

  const markRead = useCallback(async (id: string) => {
    try {
      await markNotificationAsRead(id);
      setItems((previous) => previous.map((item) => item.id === id ? { ...item, status: "read" } : item));
      setUnreadCount((count) => Math.max(0, count - 1));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to mark notification as read.");
    }
  }, []);

  return { items, unreadCount, loading, loadingMore, hasMore, error, refresh, loadMore, markRead };
}
