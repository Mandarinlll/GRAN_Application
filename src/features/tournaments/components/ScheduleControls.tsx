// 大会一覧のコントロールバー（KPIカード + 表示設定フィルター）。
"use client";

import {
  Calendar,
  User,
  UserCheck,
  Flame,
  Bookmark,
  ChevronRight,
  SlidersHorizontal,
  Filter,
  ChevronDown,
  Table,
  LayoutGrid,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Search,
  Users,
  Trophy,
  X,
} from "lucide-react";
import { useState } from "react";
import { MultiCheckSelect } from "@/features/tournaments/components/MultiCheckSelect";
import { cn } from "@/lib/utils";
import {
  CATEGORY_LABEL,
  TIER_LABEL,
  type TournamentCategory,
  type TournamentTier,
} from "@/features/tournaments/types/tournament";
import type {
  FilterState,
  SortOrder,
  StatusFilter,
} from "@/features/tournaments/hooks/useTournamentFilters";

type ViewMode = "table" | "cards";
// コントロールバーの部品サイズを揃えるための共通クラス（高さはすべて 44px）。
// 切り替えグループ（昇順/降順・一覧表/カード）: 外枠 p-1 + ボタン 36px。
const SEGMENT_GROUP = "flex items-center gap-1 bg-slate-100 p-1 rounded-xl";
const SEGMENT_BTN =
  "flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg text-xs font-bold transition";
const SEGMENT_ACTIVE = "bg-white text-emerald-700 shadow-sm";
const SEGMENT_INACTIVE = "text-slate-600 hover:text-slate-900";
// 単独ボタン（条件をリセット・表示設定の開閉）。
const BAR_BUTTON =
  "px-3 min-h-[44px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition flex items-center gap-1.5";

type Props = {
  // seasonParticipated / totalParticipated: 出場済みの大会数（今季 / 通算）。
  kpi: {
    entered: number;
    waitlist: number;
    seasonParticipated: number;
    totalParticipated: number;
  };
  filters: FilterState;
  update: <K extends keyof FilterState>(key: K, value: FilterState[K]) => void;
  reset: () => void;
  resultCount: number;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onOpenEntered: (scope?: "personal" | "team") => void;
};

const CATEGORY_OPTIONS: TournamentCategory[] = [
  "MIX_TEAM",
  "MEN_TEAM",
  "WOMEN_TEAM",
  "SINGLES",
  "DOUBLES",
];
const TIER_OPTIONS: TournamentTier[] = ["A", "AB", "B", "BC", "C", "CD", "D", "DE"];
const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: "OPEN", label: "受付中 (空きあり)" },
  { value: "WAITLIST", label: "キャンセル待ち (満員)" },
  { value: "ENTERED", label: "エントリー中のみ" },
  { value: "FINISHED", label: "終了" },
];
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => ({
  value: i + 1,
  label: `${i + 1}月`,
}));
const CATEGORY_CHOICES = CATEGORY_OPTIONS.map((c) => ({
  value: c,
  label: CATEGORY_LABEL[c],
}));
const TIER_CHOICES = TIER_OPTIONS.map((t) => ({ value: t, label: TIER_LABEL[t] }));

export function ScheduleControls({
  kpi,
  filters,
  update,
  reset,
  resultCount,
  viewMode,
  onViewModeChange,
  onOpenEntered,
}: Props) {
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className="space-y-4">
      {/* KPIカード */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <EnteredKpiButton
          icon={UserCheck}
          label="エントリー中"
          value={kpi.entered}
          onClick={() => onOpenEntered()}
        />
        <KpiCard
          icon={Flame}
          iconClass="bg-red-50 text-red-600"
          label="キャンセル待ち"
          value={kpi.waitlist}
          valueClass="text-red-600"
        />
        <KpiCard
          icon={Bookmark}
          iconClass="bg-sky-50 text-sky-600"
          label="出場大会（今季）"
          value={kpi.seasonParticipated}
          valueClass="text-sky-600"
        />
        <KpiCard
          icon={User}
          iconClass="bg-amber-50 text-amber-600"
          label="出場大会（合計）"
          value={kpi.totalParticipated}
          valueClass="text-amber-600"
        />
      </section>

      {/* コントロールバー */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm">
        <div className="p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <SlidersHorizontal className="w-4 h-4 text-emerald-600" />
              <span>表示設定</span>
            </span>
            <span className="inline-flex items-center px-3 min-h-[44px] rounded-xl text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 tabular-nums">
              {resultCount}件表示
            </span>
            {/* 条件リセット */}
            <button
                type="button"
                onClick={reset}
                className={BAR_BUTTON}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>条件をリセット</span>
              </button>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {/* 昇順・降順 */}
            <div className={SEGMENT_GROUP}>
                  <SortBtn
                    active={filters.sortOrder === "desc"}
                    onClick={() => update("sortOrder", "desc" as SortOrder)}
                    icon={ArrowDown}
                    label="降順"
                  />
                  <SortBtn
                    active={filters.sortOrder === "asc"}
                    onClick={() => update("sortOrder", "asc" as SortOrder)}
                    icon={ArrowUp}
                    label="昇順"
                  />
            </div>
            {/* ビュー切替 */}
            <div className={SEGMENT_GROUP}>
              <button
                type="button"
                onClick={() => onViewModeChange("table")}
                className={cn(
                  SEGMENT_BTN,
                  viewMode === "table"
                    ? SEGMENT_ACTIVE
                    : SEGMENT_INACTIVE,
                )}
              >
                <Table className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">一覧表</span>
              </button>
              <button
                type="button"
                onClick={() => onViewModeChange("cards")}
                className={cn(
                  SEGMENT_BTN,
                  viewMode === "cards"
                    ? SEGMENT_ACTIVE
                    : SEGMENT_INACTIVE,
                )}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">カード</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              className={BAR_BUTTON}
            >
              <Filter className="w-3.5 h-3.5 text-emerald-600" />
              <span>{settingsOpen ? "表示設定を閉じる" : "表示設定を開く"}</span>
              <ChevronDown
                className={cn(
                  "w-3.5 h-3.5 transition-transform",
                  settingsOpen && "rotate-180",
                )}
              />
            </button>
          </div>
        </div>

        {settingsOpen && (
          <div className="border-t border-slate-100 p-3.5 sm:p-5 space-y-3.5 bg-slate-50/50 rounded-b-2xl">
            {/* フィルター群 */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
              {/* 月 */}
              <FilterField icon={Calendar} iconClass="text-emerald-600" label="開催月">
                <MultiCheckSelect
                  ariaLabel="開催月"
                  allLabel="すべての月"
                  options={MONTH_OPTIONS}
                  selected={filters.month}
                  onChange={(v) => update("month", v)}
                />
              </FilterField>
              {/* 種目 */}
              <FilterField icon={Users} iconClass="text-emerald-600" label="種目・部門">
                <MultiCheckSelect
                  ariaLabel="種目・部門"
                  allLabel="すべての種目"
                  options={CATEGORY_CHOICES}
                  selected={filters.category}
                  onChange={(v) => update("category", v)}
                />
              </FilterField>
              {/* 階級 */}
              <FilterField icon={Trophy} iconClass="text-amber-500" label="対象階級">
                <MultiCheckSelect
                  ariaLabel="対象階級"
                  allLabel="すべての階級"
                  options={TIER_CHOICES}
                  selected={filters.tier}
                  onChange={(v) => update("tier", v)}
                />
              </FilterField>
              {/* 受付状況 */}
              <FilterField
                icon={Bookmark}
                iconClass="text-emerald-600"
                label="受付状況"
              >
                <MultiCheckSelect
                  ariaLabel="受付状況"
                  allLabel="すべての状況"
                  options={STATUS_OPTIONS}
                  selected={filters.status}
                  onChange={(v) => update("status", v)}
                />
              </FilterField>              {/* 検索 */}
              <div className="col-span-2 sm:col-span-1">
                <label className="text-xs font-bold text-slate-500 mb-1 flex items-center gap-1">
                  <Search className="w-3 h-3 text-slate-400" />
                  <span>大会名・会場検索</span>
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={filters.keyword}
                    onChange={(e) => update("keyword", e.target.value)}
                    placeholder="有明、秋季、ダブルス..."
                    className="w-full text-sm font-medium bg-white border border-slate-200 rounded-xl pl-8 pr-8 min-h-[44px] text-slate-700 placeholder-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  />
                  {filters.keyword && (
                    <button
                      type="button"
                      onClick={() => update("keyword", "")}
                      aria-label="検索をクリア"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function KpiCard({
  icon: Icon,
  iconClass,
  label,
  value,
  valueClass,
}: {
  icon: typeof Calendar;
  iconClass: string;
  label: string;
  value: number;
  valueClass: string;
}) {
  return (
    <div className="bg-white rounded-2xl p-3 sm:p-4 border border-slate-200 shadow-sm flex items-center gap-3">
      <div
        className={cn(
          "w-10 h-10 rounded-xl flex items-center justify-center shrink-0",
          iconClass,
        )}
      >
        <Icon className="w-5 h-5" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-bold text-slate-500">{label}</div>
        <div className="flex items-baseline gap-1">
          <span className={cn("text-lg sm:text-xl font-bold tabular-nums", valueClass)}>
            {value}
          </span>
          <span className="text-xs text-slate-400 font-bold">大会</span>
        </div>
      </div>
    </div>
  );
}

function SortBtn({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof ArrowUp;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        SEGMENT_BTN,
        active ? SEGMENT_ACTIVE : SEGMENT_INACTIVE,
      )}
    >
      <Icon className="w-3.5 h-3.5" />
      <span>{label}</span>
    </button>
  );
}

function FilterField({
  icon: Icon,
  iconClass,
  label,
  children,
}: {
  icon: typeof Calendar;
  iconClass: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="text-xs font-bold text-slate-500 mb-1 flex items-center gap-1">
        <Icon className={cn("w-3 h-3", iconClass)} />
        <span>{label}</span>
      </label>
      {children}
    </div>
  );
}

// エントリー済み大会数のカード。押すと「申込中・エントリー済み大会」を開く。
function EnteredKpiButton({
  icon: Icon,
  label,
  value,
  onClick,
}: {
  icon: typeof Bookmark;
  label: string;
  value: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="bg-white rounded-2xl p-3 sm:p-4 border border-slate-200 shadow-sm flex items-center justify-between gap-3 hover:border-emerald-300 hover:shadow-md transition group text-left min-h-[44px]"
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
          <Icon className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-bold text-slate-500">{label}</div>
          <div className="flex items-baseline gap-1">
            <span className="text-lg sm:text-xl font-bold text-emerald-600 tabular-nums">
              {value}
            </span>
            <span className="text-xs text-slate-400 font-bold">大会</span>
          </div>
        </div>
      </div>
      <ChevronRight className="w-4 h-4 text-emerald-600 shrink-0" />
    </button>
  );
}
