// 大会一覧のフィルター・ソート状態を管理するカスタムフック。
// requirements-detail-user.md 2.1 のフィルター仕様に準拠：
//  - 初期ソート: 開催日の昇順（近い順）
//  - 終了済はデフォルト非表示（受付状況「終了」で表示）
//  - 月 / 種目 / 階級 / 受付状況 / キーワードで絞り込み

import { useMemo, useState } from "react";
import type { TournamentCardData } from "@/features/tournaments/types/view";
import type {
  TournamentCategory,
  TournamentTier,
} from "@/features/tournaments/types/tournament";

// 受付状況の選択肢（複数選択可。未選択は「終了以外すべて」）。
export type StatusFilter = "OPEN" | "WAITLIST" | "ENTERED" | "FINISHED";
export type SortOrder = "asc" | "desc";

// 月・種目・階級・受付状況は複数選択。空配列は「すべて」（絞り込みなし）。
export interface FilterState {
  month: number[];
  category: TournamentCategory[];
  tier: TournamentTier[];
  status: StatusFilter[];
  keyword: string;
  sortOrder: SortOrder;
}
const INITIAL: FilterState = {
  month: [],
  category: [],
  tier: [],
  status: [],
  keyword: "",
  sortOrder: "asc",
};
export function useTournamentFilters(all: TournamentCardData[]) {
  const [filters, setFilters] = useState<FilterState>(INITIAL);

  function update<K extends keyof FilterState>(key: K, value: FilterState[K]) {
    setFilters((prev) => ({ ...prev, [key]: value }));
  }

  function reset() {
    setFilters(INITIAL);
  }

  const filtered = useMemo(() => {
    const kw = filters.keyword.trim().toLowerCase();

    const result = all.filter((t) => {
      // 受付状況（選択した状況のいずれかに当てはまれば表示）。
      // 終了済は「終了」を選んだときだけ表示し、未選択のときも隠す。
      const isFinished = t.isPast || t.status === "FINISHED";
      const matchesStatus = (s: StatusFilter): boolean => {
        if (s === "FINISHED") return isFinished;
        if (isFinished) return false;
        if (s === "OPEN") return t.capacityStatus === "OPEN" || t.capacityStatus === "FEW";
        if (s === "WAITLIST") return t.capacityStatus === "FULL";
        return t.isEntered;
      };
      if (filters.status.length === 0) {
        if (isFinished) return false;
      } else if (!filters.status.some(matchesStatus)) {
        return false;
      }
      // 月・種目・階級（選択した値のいずれかに一致）。
      if (filters.month.length > 0 && !filters.month.includes(t.month)) return false;
      if (filters.category.length > 0 && !filters.category.includes(t.category)) {
        return false;
      }
      if (filters.tier.length > 0 && !filters.tier.includes(t.tier)) return false;      // キーワード（大会名・会場）。
      if (kw) {
        const hay = `${t.title} ${t.venue}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    // ソート（開催日）。
    result.sort((a, b) => {
      const cmp = a.eventDate.localeCompare(b.eventDate);
      return filters.sortOrder === "asc" ? cmp : -cmp;
    });

    return result;
  }, [all, filters]);

  // KPI 用の集計（全データ基準。終了済を除いた受付関連の件数）。
  const kpi = useMemo(() => {
    const upcoming = all.filter((t) => !t.isPast && t.status !== "FINISHED");
    return {
      total: all.length,
      open: upcoming.filter(
        (t) => t.status === "OPEN" && (t.capacityStatus === "OPEN" || t.capacityStatus === "FEW"),
      ).length,
      // キャンセル待ち: 満員でキャンセル待ちを受け付けている大会の数。
      waitlist: upcoming.filter(
        (t) => t.status === "OPEN" && t.capacityStatus === "FULL",
      ).length,
      // エントリー済み: ログインユーザー/チームが確定済みの、開催前の大会の数。
      entered: upcoming.filter((t) => t.isEntered).length,
    };
  }, [all]);

  return { filters, update, reset, filtered, kpi };
}
