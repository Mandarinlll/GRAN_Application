import { describe, it, expect } from "vitest";
import {
  calcAcceptDeadline,
  isOfferExpired,
} from "@/features/entries/utils/waitlistOffer";

describe("calcAcceptDeadline", () => {
  it("送信から24時間後（JST）を返す", () => {
    // 2025-01-01 00:00:00 UTC = JST 09:00
    expect(calcAcceptDeadline(new Date("2025-01-01T00:00:00Z"))).toBe(
      "2025-01-02 09:00:00",
    );
  });
  it("日付をまたぐ", () => {
    expect(calcAcceptDeadline(new Date("2025-01-31T16:00:00Z"))).toBe(
      "2025-02-02 01:00:00",
    );
  });
});

describe("isOfferExpired", () => {
  it("期限ちょうどは有効、1秒過ぎで期限切れ", () => {
    expect(isOfferExpired("2025-01-02 09:00:00", "2025-01-02 09:00:00")).toBe(false);
    expect(isOfferExpired("2025-01-02 09:00:00", "2025-01-02 09:00:01")).toBe(true);
  });
  it("期限が未設定なら期限切れにしない", () => {
    expect(isOfferExpired(null, "2099-01-01 00:00:00")).toBe(false);
  });
});
