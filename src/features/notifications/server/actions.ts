"use server";
// 通知ページの Server Actions（既読化）。
// セッション検証を冒頭で行い、更新は本人の通知のみに限定する。
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSession } from "@/lib/session";
import {
  markAllRead,
  markRead,
} from "@/features/notifications/server/inboxRepository";
import {
  deletePushSubscription,
  savePushSubscription,
} from "@/features/notifications/server/pushRepository";

const idSchema = z.string().min(1).max(100);

export async function markNotificationReadAction(
  notificationId: unknown,
): Promise<{ ok: boolean }> {
  const session = await getSession();
  if (!session) return { ok: false };
  const parsed = idSchema.safeParse(notificationId);
  if (!parsed.success) return { ok: false };
  markRead(session.sub, parsed.data);
  revalidatePath("/notifications");
  return { ok: true };
}

export async function markAllNotificationsReadAction(): Promise<{
  ok: boolean;
}> {
  const session = await getSession();
  if (!session) return { ok: false };
  markAllRead(session.sub);
  revalidatePath("/notifications");
  return { ok: true };
}

// ---- Webプッシュ購読 ----
const subscribeSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(1).max(500),
    auth: z.string().min(1).max(500),
  }),
});

export async function subscribePushAction(
  input: unknown,
): Promise<{ ok: boolean }> {
  const session = await getSession();
  if (!session) return { ok: false };
  const parsed = subscribeSchema.safeParse(input);
  if (!parsed.success) return { ok: false };
  savePushSubscription(session.sub, {
    endpoint: parsed.data.endpoint,
    p256dh: parsed.data.keys.p256dh,
    auth: parsed.data.keys.auth,
  });
  return { ok: true };
}

export async function unsubscribePushAction(
  endpoint: unknown,
): Promise<{ ok: boolean }> {
  const session = await getSession();
  if (!session) return { ok: false };
  const parsed = z.string().url().max(2000).safeParse(endpoint);
  if (!parsed.success) return { ok: false };
  deletePushSubscription(session.sub, parsed.data);
  return { ok: true };
}