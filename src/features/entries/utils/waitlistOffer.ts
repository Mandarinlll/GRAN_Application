// キャンセル待ち繰り上がりの期限計算（純粋関数）。
// 日時は DB と同じ JST の "YYYY-MM-DD HH:MM:SS" で扱い、文字列比較で前後を判定する。
import { toJstString } from "@/features/notifications/utils/schedule";

// 繰り上がり案内の承諾期限（通知送信から24時間: requirements-detail-user.md 3.3）。
export const OFFER_VALID_HOURS = 24;

// 案内送信時刻から承諾期限（JST）を求める。
export function calcAcceptDeadline(now: Date): string {
  return toJstString(new Date(now.getTime() + OFFER_VALID_HOURS * 60 * 60 * 1000));
}

// 承諾期限を過ぎているか（期限ちょうどは有効）。
export function isOfferExpired(acceptDeadline: string | null, nowJst: string): boolean {
  return acceptDeadline !== null && nowJst > acceptDeadline;
}
