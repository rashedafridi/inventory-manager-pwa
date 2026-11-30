import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  where,
  serverTimestamp,
} from "firebase/firestore";

import { getDb } from "@/lib/firebase/client";
import { COLLECTIONS } from "@/types/firestore-schema";
import type { StockTransaction } from "@/types/inventory";

export async function createStockTransaction(
  transaction: Omit<StockTransaction, "createdAt">
): Promise<void> {
  await setDoc(
    doc(
      getDb(),
      COLLECTIONS.STOCK_TRANSACTIONS,
      transaction.id
    ),
    {
      ...transaction,
      createdAt: serverTimestamp(),
    }
  );
}

export async function getProductStockHistory(
  productId: string,
  pageSize = 50
) {
  const q = query(
    collection(getDb(), COLLECTIONS.STOCK_TRANSACTIONS),
    where("productId", "==", productId),
    orderBy("createdAt", "desc"),
    limit(pageSize)
  );

  const snapshot = await getDocs(q);

  return snapshot.docs.map((item) => ({
    id: item.id,
    ...item.data(),
  }));
}