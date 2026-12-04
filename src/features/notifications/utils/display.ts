// 通知の表示用ヘルパー（一覧・詳細で共用）。
import {
  Bell,
  CalendarClock,
  CheckCircle2,
  Megaphone,
  Siren,
  Ticket,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import type {
  InboxKind,
  InboxNotification,
} from "@/features/notifications/types/notification";

export const KIND_ICON: Record<InboxKind, typeof Bell> = {
  REMINDER_7DAYS: CalendarClock,
  MEMBER_ASSIGN: Users,
  TEAM_INVITE: UserPlus,
  ANNOUNCEMENT: Megaphone,
  URGENT: Siren,
  WAITLIST_OFFER: Ticket,
  ENTRY_CONFIRMED: CheckCircle2,
  ENTRY_CANCELLED: XCircle,
};

export const KIND_LABEL: Record<InboxKind, string> = {
  REMINDER_7DAYS: "リマインド",
  MEMBER_ASSIGN: "メンバー指定の依頼",
  TEAM_INVITE: "チームへの招待",
  ANNOUNCEMENT: "運営からのお知らせ",
  URGENT: "緊急のお知らせ",
  WAITLIST_OFFER: "キャンセル待ちの繰り上がり",
  ENTRY_CONFIRMED: "エントリー完了",
  ENTRY_CANCELLED: "キャンセル受付",
};

// "YYYY-MM-DD HH:MM:SS" → "M/D HH:MM"。
export function formatReceivedAt(value: string): string {
  const [date, time = ""] = value.split(" ");
  const [, m, d] = date.split("-");
  return `${Number(m)}/${Number(d)} ${time.slice(0, 5)}`;
}

// 未対応の要対応通知か（リマインドは対応不要）。
export function needsAction(n: InboxNotification): boolean {
  return (
    (n.kind === "MEMBER_ASSIGN" ||
      n.kind === "TEAM_INVITE" ||
      n.kind === "WAITLIST_OFFER") &&
    !n.isResolved
  );
}
