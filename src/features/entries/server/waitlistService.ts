// キャンセル待ちの繰り上がり処理（案内の通知・期限切れ・承諾・辞退）。
//
// 常駐のバッチ/cron が無い構成のため、期限切れの検知は
// 「画面表示時」と「キャンセル・承諾・辞退の操作時」に行う（inboxService と同じ遅延実行）。
// 次点者繰り上がりの入口は promoteWaitlist に一本化している
// （キャンセル・辞退・期限切れのいずれからも同じ処理を呼ぶ）。
import {
  acceptOffer,
  declineOffer,
  expireOffer,
  listOverdueOffers,
  offerNextWaitlist,
  type RespondFailReason,
} from "@/features/entries/server/waitlistRepository";
import {
  createNotificationIfAbsent,
  resolveNotification,
} from "@/features/notifications/server/inboxRepository";
import { logNotification } from "@/features/notifications/server/notificationRepository";
import { toJstString } from "@/features/notifications/utils/schedule";
import { formatEventDate } from "@/utils/date";

export function offerDedupeKey(waitlistId: string): string {
  return `WAITLIST_OFFER:${waitlistId}`;
}

// "YYYY-MM-DD HH:MM:SS" → "M月D日 HH:MM"。
function formatDeadline(value: string): string {
  const [date, time = ""] = value.split(" ");
  const [, m, d] = date.split("-");
  return `${Number(m)}月${Number(d)}日 ${time.slice(0, 5)}`;
}

// 空き枠があれば待機者の先頭から繰り上がり案内を出す。案内した件数を返す。
export function promoteWaitlist(tournamentId: string, now: Date = new Date()): number {
  const offers = offerNextWaitlist(tournamentId, now);
  for (const o of offers) {
    const deadline = formatDeadline(o.acceptDeadline);
    const body =
      `キャンセル待ちの【${o.tournamentTitle}】（${formatEventDate(o.eventDate)} 開催）に空きが出ました。` +
      `${deadline} までに通知の画面から「承諾する」を押すとエントリーが確定します。` +
      `期限を過ぎるか辞退すると、次の待機者へ繰り上がります。`;
    createNotificationIfAbsent({
      userId: o.userId,
      kind: "WAITLIST_OFFER",
      tournamentId: o.tournamentId,
      entryId: null,
      title: "【要対応】キャンセル待ちが繰り上がりました",
      body,
      dedupeKey: offerDedupeKey(o.waitlistId),
      refId: o.waitlistId,
    });
    logNotification({
      deliveryType: "WAITLIST_OFFER",
      userId: o.userId,
      recipientEmail: o.email,
      tournamentId: o.tournamentId,
      messagePayload: `繰り上がり案内: ${o.tournamentTitle}（順位 ${o.queueNumber} / 承諾期限 ${o.acceptDeadline}）`,
    });
  }
  return offers.length;
}

// 承諾期限を過ぎた案内を期限切れにし、空いた枠を次の待機者へ繰り上げる。
export function expireOverdueOffers(now: Date = new Date()): number {
  const nowJst = toJstString(now);
  const overdue = listOverdueOffers(nowJst);
  const tournamentIds = new Set<string>();
  let expired = 0;
  for (const o of overdue) {
    if (!expireOffer(o.id, nowJst)) continue;
    expired += 1;
    tournamentIds.add(o.tournamentId);
    resolveNotification(offerDedupeKey(o.id));
    createNotificationIfAbsent({
      userId: o.userId,
      kind: "ANNOUNCEMENT",
      tournamentId: o.tournamentId,
      entryId: null,
      title: "繰り上がりの承諾期限が過ぎました",
      body: `【${o.tournamentTitle}】の繰り上がり案内は、承諾期限（24時間）を過ぎたため無効になりました。次の待機者へ枠をお譲りしました。`,
      dedupeKey: `WAITLIST_EXPIRED:${o.id}`,
    });
  }
  for (const tournamentId of tournamentIds) promoteWaitlist(tournamentId, now);
  return expired;
}

const FAIL_MESSAGE: Record<RespondFailReason, string> = {
  NOT_FOUND: "繰り上がりの案内が見つかりません。",
  FORBIDDEN: "この案内に回答する権限がありません。",
  NOT_OFFERED: "この案内は無効です（回答済み、または承諾期限を過ぎています）。",
  EXPIRED: "承諾期限（24時間）を過ぎたため、この案内は無効になりました。",
  DUPLICATE: "この大会には既にエントリー済みです。",
  TOURNAMENT_UNAVAILABLE: "この大会は現在、エントリーを受け付けていません。",
};

export interface RespondOfferResult {
  ok: boolean;
  message: string;
  // 承諾に成功したとき。
  entryId?: string;
}

// 繰り上がり案内への回答（承諾 / 辞退）。
export function respondToWaitlistOffer(params: {
  waitlistId: string;
  userId: string;
  userEmail: string;
  accept: boolean;
  now?: Date;
}): RespondOfferResult {
  const now = params.now ?? new Date();
  // 期限切れを先に反映する（期限を過ぎた案内は承諾できない）。
  expireOverdueOffers(now);
  if (params.accept) {
    const r = acceptOffer(params.waitlistId, params.userId, now);
    if (!r.ok) return { ok: false, message: FAIL_MESSAGE[r.reason] };
    resolveNotification(offerDedupeKey(params.waitlistId));
    logNotification({
      deliveryType: "ENTRY_CONFIRMED",
      userId: params.userId,
      recipientEmail: params.userEmail,
      tournamentId: r.tournamentId,
      entryId: r.entry.id,
      messagePayload: `繰り上がり承諾によるエントリー完了: ${r.tournamentTitle}`,
    });
    return {
      ok: true,
      message: "繰り上がりを承諾し、エントリーが確定しました。",
      entryId: r.entry.id,
    };
  }
  const r = declineOffer(params.waitlistId, params.userId);
  if (!r.ok) return { ok: false, message: FAIL_MESSAGE[r.reason] };
  resolveNotification(offerDedupeKey(params.waitlistId));
  // 辞退で空いた枠を次の待機者へ。
  promoteWaitlist(r.tournamentId, now);
  return { ok: true, message: "繰り上がりを辞退しました。" };
}
