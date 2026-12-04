// Webプッシュの送信。
// VAPID 鍵（環境変数 VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT）が未設定の場合は何もしない。
// 送信は結果を待たない（失敗してもアプリ内通知・業務処理には影響させない）。
import * as webpush from "web-push";
import {
  deletePushSubscriptionByEndpoint,
  listPushSubscriptions,
} from "@/features/notifications/server/pushRepository";

export interface PushPayload {
  title: string;
  body: string;
  // クリック時に開くパス。
  url: string;
}

let configured: boolean | null = null;

function ensureConfigured(): boolean {
  if (configured !== null) return configured;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) {
    configured = false;
    return false;
  }
  try {
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || "mailto:admin@example.com",
      pub,
      priv,
    );
    configured = true;
  } catch {
    configured = false;
  }
  return configured;
}

// ユーザーの全端末へ送信する。購読が失効（404/410）していれば削除する。
export function sendPushToUser(userId: string, payload: PushPayload): void {
  if (!ensureConfigured()) return;
  let subs;
  try {
    subs = listPushSubscriptions(userId);
  } catch {
    return;
  }
  const body = JSON.stringify(payload);
  for (const s of subs) {
    webpush
      .sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        body,
        { TTL: 60 * 60 * 24 },
      )
      .catch((e: { statusCode?: number }) => {
        if (e?.statusCode === 404 || e?.statusCode === 410) {
          deletePushSubscriptionByEndpoint(s.endpoint);
        }
      });
  }
}
