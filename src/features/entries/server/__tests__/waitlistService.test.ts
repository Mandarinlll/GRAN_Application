// キャンセル待ちの繰り上がり（案内・承諾・辞退・期限切れ）のユニットテスト（インメモリDB）。
import { describe, it, expect } from "vitest";
import { createUser } from "@/features/auth/server/userRepository";
import { createTournament, findTournamentWithStats } from "@/features/tournaments/server/tournamentRepository";
import {
  cancelEntry,
  createConfirmedEntry,
  createWaitlist,
} from "@/features/entries/server/entryRepository";
import {
  expireOverdueOffers,
  promoteWaitlist,
  respondToWaitlistOffer,
} from "@/features/entries/server/waitlistService";
import { listNotifications } from "@/features/notifications/server/inboxRepository";
import { db } from "@/lib/db";

let seq = 0;
function user() {
  seq += 1;
  return createUser({
    email: `waitlist-test-${seq}@example.com`,
    passwordHash: "x",
    realName: `待機${seq}`,
    kanaName: "タイキ",
    nickname: `wl${seq}`,
    gender: "MALE",
    birthDate: "1990-01-01",
    phoneNumber: null,
    declaredClass: "C",
    granLevel: 500,
  });
}

function tournament(capacity: number) {
  seq += 1;
  return createTournament({
    title: `繰り上がり大会${seq}`,
    category: "SINGLES",
    tier: "C",
    eventDate: "2099-12-31",
    startTime: "10:00",
    venue: "テストコート",
    capacity,
    entryFee: 1000,
    status: "OPEN",
    entryStartAt: "2000-01-01 00:00:00",
    entryEndAt: "2099-12-30 00:00:00",
    genderDivision: "MEN",
    surface: "HARD",
  });
}

function confirm(tournamentId: string, userId: string) {
  const r = createConfirmedEntry({
    tournamentId,
    userId,
    teamId: null,
    category: "SINGLES",
    members: [{ memberType: "REGISTERED", userId, guestName: null, orderNo: 1 }],
  });
  if (!r.ok) throw new Error("entry failed");
  return r.entry;
}

function wait(tournamentId: string, userId: string) {
  const r = createWaitlist({ tournamentId, userId, teamId: null });
  if (!r.ok) throw new Error("waitlist failed");
  return r.waitlist;
}

function freeSlot(entryId: string) {
  cancelEntry({
    entryId,
    daysBefore: 30,
    feeRate: 0,
    feeAmount: 0,
    isPaid: false,
    adminStatus: "NOT_REQUIRED",
  });
}

function statusOf(id: string): string {
  return (db.prepare("SELECT status FROM waitlists WHERE id = ?").get(id) as { status: string }).status;
}

function setup() {
  const t = tournament(1);
  const a = user();
  const b = user();
  const c = user();
  const entryA = confirm(t.id, a.id);
  const wb = wait(t.id, b.id);
  const wc = wait(t.id, c.id);
  return { t, a, b, c, entryA, wb, wc };
}

describe("キャンセル待ちの繰り上がり", () => {
  it("枠が空くと待機順位の先頭だけに案内が届き、枠は確保される", () => {
    const { t, b, c, entryA, wb, wc } = setup();
    freeSlot(entryA.id);
    expect(promoteWaitlist(t.id)).toBe(1);
    expect(statusOf(wb.id)).toBe("OFFERED");
    expect(statusOf(wc.id)).toBe("WAITING");
    const offer = listNotifications(b.id).find((n) => n.kind === "WAITLIST_OFFER");
    expect(offer?.refId).toBe(wb.id);
    expect(listNotifications(c.id)).toHaveLength(0);
    // 案内中の枠は他の人の通常申込に使えない。
    expect(findTournamentWithStats(t.id)?.remaining).toBe(0);
    const d = user();
    const direct = createConfirmedEntry({
      tournamentId: t.id,
      userId: d.id,
      teamId: null,
      category: "SINGLES",
      members: [{ memberType: "REGISTERED", userId: d.id, guestName: null, orderNo: 1 }],
    });
    expect(direct).toEqual({ ok: false, reason: "FULL" });
    // 二重に呼んでも追加の案内は出ない。
    expect(promoteWaitlist(t.id)).toBe(0);
  });

  it("承諾すると確定エントリーになり、通知は対応済みになる", () => {
    const { t, b, entryA, wb } = setup();
    freeSlot(entryA.id);
    promoteWaitlist(t.id);
    const r = respondToWaitlistOffer({
      waitlistId: wb.id,
      userId: b.id,
      userEmail: b.email,
      accept: true,
    });
    expect(r.ok).toBe(true);
    expect(statusOf(wb.id)).toBe("ACCEPTED");
    const row = db
      .prepare("SELECT status FROM entries WHERE id = ?")
      .get(r.entryId ?? "") as { status: string };
    expect(row.status).toBe("CONFIRMED");
    expect(listNotifications(b.id).find((n) => n.kind === "WAITLIST_OFFER")?.isResolved).toBe(true);
    expect(findTournamentWithStats(t.id)?.confirmedCount).toBe(1);
  });

  it("他人の案内には回答できない", () => {
    const { t, c, entryA, wb } = setup();
    freeSlot(entryA.id);
    promoteWaitlist(t.id);
    const r = respondToWaitlistOffer({
      waitlistId: wb.id,
      userId: c.id,
      userEmail: c.email,
      accept: true,
    });
    expect(r.ok).toBe(false);
    expect(statusOf(wb.id)).toBe("OFFERED");
  });

  it("辞退すると次の待機者へ繰り上がる", () => {
    const { t, b, c, entryA, wb, wc } = setup();
    freeSlot(entryA.id);
    promoteWaitlist(t.id);
    const r = respondToWaitlistOffer({
      waitlistId: wb.id,
      userId: b.id,
      userEmail: b.email,
      accept: false,
    });
    expect(r.ok).toBe(true);
    expect(statusOf(wb.id)).toBe("DECLINED");
    expect(statusOf(wc.id)).toBe("OFFERED");
    expect(listNotifications(c.id).some((n) => n.kind === "WAITLIST_OFFER")).toBe(true);
  });

  it("24時間を過ぎると期限切れになり、承諾できず、次の待機者へ繰り上がる", () => {
    const { t, b, c, entryA, wb, wc } = setup();
    freeSlot(entryA.id);
    const start = new Date();
    promoteWaitlist(t.id, start);
    // 期限の直前はまだ有効。
    expect(expireOverdueOffers(new Date(start.getTime() + 23 * 3600 * 1000))).toBe(0);
    expect(statusOf(wb.id)).toBe("OFFERED");
    const later = new Date(start.getTime() + 25 * 3600 * 1000);
    const r = respondToWaitlistOffer({
      waitlistId: wb.id,
      userId: b.id,
      userEmail: b.email,
      accept: true,
      now: later,
    });
    expect(r.ok).toBe(false);
    expect(statusOf(wb.id)).toBe("EXPIRED");
    expect(statusOf(wc.id)).toBe("OFFERED");
    const nb = listNotifications(b.id);
    expect(nb.find((n) => n.kind === "WAITLIST_OFFER")?.isResolved).toBe(true);
    expect(nb.some((n) => n.title.includes("承諾期限"))).toBe(true);
    expect(listNotifications(c.id).some((n) => n.kind === "WAITLIST_OFFER")).toBe(true);
  });

  it("待機者がいなければ何もしない / 中止された大会には案内しない", () => {
    const t = tournament(1);
    expect(promoteWaitlist(t.id)).toBe(0);
    const u = user();
    wait(t.id, u.id);
    db.prepare("UPDATE tournaments SET status = 'CANCELLED' WHERE id = ?").run(t.id);
    expect(promoteWaitlist(t.id)).toBe(0);
  });
});
