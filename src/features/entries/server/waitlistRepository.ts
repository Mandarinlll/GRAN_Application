// waitlists の繰り上がり処理（案内・承諾・辞退・期限切れ）を扱うリポジトリ。
// SQL はこの層にのみ閉じ込める（コーディング規約 6）。
//
// 枠の考え方:
//  - 確定エントリー（CONFIRMED/ATTENDED）と、案内中（OFFERED）の合計が定員を超えないようにする。
//    案内中の枠は承諾待ちで確保され、他の人の通常申込には使えない。
//  - 案内・承諾・辞退・期限切れはいずれも BEGIN IMMEDIATE のトランザクション内で行う。
import { db, NOW_JST } from "@/lib/db";
import { runInTransaction } from "@/lib/transaction";
import type { Entry, MemberType } from "@/features/entries/types/entry";
import type { TournamentCategory } from "@/features/tournaments/types/tournament";
import { memberCountRange } from "@/features/tournaments/utils/category";
import {
  hasActiveEntry,
  insertConfirmedEntry,
  toWaitlist,
  type WaitlistRow,
} from "@/features/entries/server/entryRepository";
import { calcAcceptDeadline, isOfferExpired } from "@/features/entries/utils/waitlistOffer";
import { toJstString } from "@/features/notifications/utils/schedule";

// 案内を出した結果（通知の宛先・本文の材料）。
export interface OfferedWaitlist {
  waitlistId: string;
  userId: string;
  email: string;
  tournamentId: string;
  tournamentTitle: string;
  eventDate: string;
  queueNumber: number;
  acceptDeadline: string;
}

// 案内を出せる大会か（中止・未公開・終了は対象外。締切後の空きは案内する）。
const OFFERABLE_STATUSES = new Set(["OPEN", "CLOSED"]);

interface TournamentSlotRow {
  id: string;
  title: string;
  status: string;
  capacity: number;
  event_date: string;
  category: TournamentCategory;
  team_size_min: number | null;
  team_size_max: number | null;
}

function findTournamentSlot(tournamentId: string): TournamentSlotRow | undefined {
  return db
    .prepare(
      `SELECT id, title, status, capacity, event_date, category,
              team_size_min, team_size_max
         FROM tournaments WHERE id = ?`,
    )
    .get(tournamentId) as TournamentSlotRow | undefined;
}

function countHeldSlots(tournamentId: string): { confirmed: number; offered: number } {
  const confirmed = db
    .prepare(
      `SELECT COUNT(*) AS c FROM entries
        WHERE tournament_id = ? AND status IN ('CONFIRMED','ATTENDED')`,
    )
    .get(tournamentId) as { c: number };
  const offered = db
    .prepare(
      `SELECT COUNT(*) AS c FROM waitlists
        WHERE tournament_id = ? AND status = 'OFFERED'`,
    )
    .get(tournamentId) as { c: number };
  return { confirmed: confirmed.c, offered: offered.c };
}

// 空き枠の数だけ、待機中（WAITING）の先頭から順に OFFERED にする。
// 空きが無い・待機者がいない・案内できない大会なら空配列を返す。
export function offerNextWaitlist(
  tournamentId: string,
  now: Date = new Date(),
): OfferedWaitlist[] {
  const nowJst = toJstString(now);
  const deadline = calcAcceptDeadline(now);
  const result = runInTransaction(() => {
    const offers: OfferedWaitlist[] = [];
    const t = findTournamentSlot(tournamentId);
    if (!t || !OFFERABLE_STATUSES.has(t.status) || t.event_date < nowJst.slice(0, 10)) {
      return { ok: true as const, offers };
    }
    const held = countHeldSlots(tournamentId);
    let free = t.capacity - held.confirmed - held.offered;
    while (free > 0) {
      // 次点者の抽出（BEGIN IMMEDIATE により他の処理と排他）。
      const next = db
        .prepare(
          `SELECT w.*, u.email AS u_email FROM waitlists w
             JOIN users u ON u.id = w.user_id
            WHERE w.tournament_id = ? AND w.status = 'WAITING'
            ORDER BY w.queue_number ASC LIMIT 1`,
        )
        .get(tournamentId) as (WaitlistRow & { u_email: string }) | undefined;
      if (!next) break;
      // 既に確定エントリーを持っている人には案内しない（期限切れ扱いで飛ばす）。
      if (hasActiveEntry(tournamentId, next.user_id, next.team_id)) {
        db.prepare(
          `UPDATE waitlists SET status = 'EXPIRED', updated_at = ${NOW_JST} WHERE id = ?`,
        ).run(next.id);
        continue;
      }
      db.prepare(
        `UPDATE waitlists
            SET status = 'OFFERED', offered_at = ${NOW_JST}, accept_deadline = ?,
                updated_at = ${NOW_JST}
          WHERE id = ?`,
      ).run(deadline, next.id);
      offers.push({
        waitlistId: next.id,
        userId: next.user_id,
        email: next.u_email,
        tournamentId,
        tournamentTitle: t.title,
        eventDate: t.event_date,
        queueNumber: next.queue_number,
        acceptDeadline: deadline,
      });
      free -= 1;
    }
    return { ok: true as const, offers };
  });
  return result.offers;
}

// 承諾期限を過ぎた案内中のレコード。
export function listOverdueOffers(
  nowJst: string,
): Array<{ id: string; userId: string; tournamentId: string; tournamentTitle: string }> {
  const rows = db
    .prepare(
      `SELECT w.id AS id, w.user_id AS user_id, w.tournament_id AS tournament_id,
              t.title AS title
         FROM waitlists w JOIN tournaments t ON t.id = w.tournament_id
        WHERE w.status = 'OFFERED' AND w.accept_deadline IS NOT NULL
          AND w.accept_deadline < ?`,
    )
    .all(nowJst) as Array<{
    id: string;
    user_id: string;
    tournament_id: string;
    title: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    tournamentId: r.tournament_id,
    tournamentTitle: r.title,
  }));
}

// 期限切れにする。まだ案内中で期限を過ぎている場合のみ更新し、更新できたら true。
export function expireOffer(waitlistId: string, nowJst: string): boolean {
  const res = db
    .prepare(
      `UPDATE waitlists SET status = 'EXPIRED', updated_at = ${NOW_JST}
        WHERE id = ? AND status = 'OFFERED'
          AND accept_deadline IS NOT NULL AND accept_deadline < ?`,
    )
    .run(waitlistId, nowJst);
  return Number(res.changes) > 0;
}

export type RespondFailReason =
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "NOT_OFFERED"
  | "EXPIRED"
  | "DUPLICATE"
  | "TOURNAMENT_UNAVAILABLE";

export type AcceptOfferResult =
  | { ok: true; entry: Entry; tournamentId: string; tournamentTitle: string }
  | { ok: false; reason: RespondFailReason };

// 承諾して確定エントリーにする（waitlists の更新とエントリー生成を1トランザクションで行う）。
// 団体戦・ダブルスの出場メンバーは未定枠（PENDING）で作り、後から指定してもらう。
export function acceptOffer(
  waitlistId: string,
  userId: string,
  now: Date = new Date(),
): AcceptOfferResult {
  const nowJst = toJstString(now);
  return runInTransaction<AcceptOfferResult>(() => {
    const row = db
      .prepare("SELECT * FROM waitlists WHERE id = ?")
      .get(waitlistId) as WaitlistRow | undefined;
    if (!row) return { ok: false, reason: "NOT_FOUND" };
    const wl = toWaitlist(row);
    if (wl.userId !== userId) return { ok: false, reason: "FORBIDDEN" };
    if (wl.status !== "OFFERED") return { ok: false, reason: "NOT_OFFERED" };
    if (isOfferExpired(wl.acceptDeadline, nowJst)) {
      return { ok: false, reason: "EXPIRED" };
    }
    const t = findTournamentSlot(wl.tournamentId);
    if (!t || !OFFERABLE_STATUSES.has(t.status)) {
      return { ok: false, reason: "TOURNAMENT_UNAVAILABLE" };
    }
    if (hasActiveEntry(wl.tournamentId, wl.userId, wl.teamId)) {
      return { ok: false, reason: "DUPLICATE" };
    }
    // 自分の案内で確保済みの枠を使うため、確定数だけで定員を確認する。
    const held = countHeldSlots(wl.tournamentId);
    if (held.confirmed >= t.capacity) {
      return { ok: false, reason: "TOURNAMENT_UNAVAILABLE" };
    }
    const range = memberCountRange(t.category, t.team_size_min, t.team_size_max);
    const members: Array<{
      memberType: MemberType;
      userId: string | null;
      guestName: string | null;
      orderNo: number;
    }> =
      t.category === "SINGLES"
        ? [{ memberType: "REGISTERED", userId: wl.userId, guestName: null, orderNo: 1 }]
        : Array.from({ length: range.min }, (_, i) => ({
            memberType: "PENDING" as const,
            userId: null,
            guestName: null,
            orderNo: i + 1,
          }));
    const entry = insertConfirmedEntry({
      tournamentId: wl.tournamentId,
      userId: wl.userId,
      teamId: wl.teamId,
      category: t.category,
      members,
    });
    db.prepare(
      `UPDATE waitlists SET status = 'ACCEPTED', updated_at = ${NOW_JST} WHERE id = ?`,
    ).run(waitlistId);
    return { ok: true, entry, tournamentId: t.id, tournamentTitle: t.title };
  });
}

export type DeclineOfferResult =
  | { ok: true; tournamentId: string }
  | { ok: false; reason: RespondFailReason };

// 辞退する（案内中のレコードのみ）。
export function declineOffer(waitlistId: string, userId: string): DeclineOfferResult {
  return runInTransaction<DeclineOfferResult>(() => {
    const row = db
      .prepare("SELECT * FROM waitlists WHERE id = ?")
      .get(waitlistId) as WaitlistRow | undefined;
    if (!row) return { ok: false, reason: "NOT_FOUND" };
    if (row.user_id !== userId) return { ok: false, reason: "FORBIDDEN" };
    if (row.status !== "OFFERED") return { ok: false, reason: "NOT_OFFERED" };
    db.prepare(
      `UPDATE waitlists SET status = 'DECLINED', updated_at = ${NOW_JST} WHERE id = ?`,
    ).run(waitlistId);
    return { ok: true, tournamentId: row.tournament_id };
  });
}
