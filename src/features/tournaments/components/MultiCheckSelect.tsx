// 複数選択できるチェックボックス型のプルダウン。
// 何も選ばない状態は「すべて」を意味する（絞り込みなし）。
"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export interface MultiOption<T extends string | number> {
  value: T;
  label: string;
}

type Props<T extends string | number> = {
  options: Array<MultiOption<T>>;
  selected: T[];
  onChange: (next: T[]) => void;
  // 未選択（すべて）のときの表示。
  allLabel: string;
  ariaLabel: string;
};

export function MultiCheckSelect<T extends string | number>({
  options,
  selected,
  onChange,
  allLabel,
  ariaLabel,
}: Props<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // 外側のクリック・Esc で閉じる。
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function toggle(value: T) {
    onChange(
      selected.includes(value)
        ? selected.filter((v) => v !== value)
        : [...selected, value],
    );
  }

  const summary =
    selected.length === 0
      ? allLabel
      : selected.length === 1
        ? (options.find((o) => o.value === selected[0])?.label ?? allLabel)
        : `${selected.length}件を選択中`;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "filter-select flex items-center justify-between gap-2 text-left",
          selected.length > 0 && "border-emerald-400 text-emerald-700",
        )}
      >
        <span className="truncate">{summary}</span>
        <ChevronDown
          className={cn("w-4 h-4 shrink-0 text-slate-400 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          className="absolute z-30 left-0 right-0 mt-1 min-w-[180px] max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg p-1"
        >
          <button
            type="button"
            onClick={() => onChange([])}
            className="w-full text-left px-2.5 min-h-[40px] rounded-lg text-xs font-bold text-slate-500 hover:bg-slate-50"
          >
            選択をクリア（{allLabel}）
          </button>
          {options.map((o) => {
            const checked = selected.includes(o.value);
            return (
              <label
                key={String(o.value)}
                className="flex items-center gap-2 px-2.5 min-h-[40px] rounded-lg text-sm text-slate-700 cursor-pointer hover:bg-slate-50"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(o.value)}
                  className="sr-only peer"
                />
                <span
                  className={cn(
                    "w-4 h-4 rounded border flex items-center justify-center shrink-0 peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-500",
                    checked
                      ? "bg-emerald-600 border-emerald-600 text-white"
                      : "bg-white border-slate-300",
                  )}
                >
                  {checked && <Check className="w-3 h-3" />}
                </span>
                <span className="truncate">{o.label}</span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
