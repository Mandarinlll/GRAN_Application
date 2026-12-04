// push_subscriptions テーブル（Webプッシュ購読）へのアクセスを集約するリポジトリ。
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";

export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

// 購読を保存する。同じ endpoint が既にあれば持ち主と鍵を更新する（端末でログインし直した場合など）。
export function savePushSubscription(
  userId: string,
  sub: PushSubscriptionRecord,
): void {
  db.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
       user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
  ).run(randomUUID(), userId, sub.endpoint, sub.p256dh, sub.auth);
}

// 本人の購読のみ削除する。
export function deletePushSubscription(userId: string, endpoint: string): void {
  db.prepare(
    "DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?",
  ).run(userId, endpoint);
}

// 送信失敗（410/404）した購読を endpoint 指定で削除する。
export function deletePushSubscriptionByEndpoint(endpoint: string): void {
  db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint);
}

export function listPushSubscriptions(userId: string): PushSubscriptionRecord[] {
  return db
    .prepare(
      "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?",
    )
    .all(userId) as unknown as PushSubscriptionRecord[];
}
