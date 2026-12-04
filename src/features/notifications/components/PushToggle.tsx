// Webプッシュ通知の ON/OFF（この端末のブラウザ単位）。
"use client";

import { useEffect, useState, useTransition } from "react";
import { BellRing } from "lucide-react";
import {
  subscribePushAction,
  unsubscribePushAction,
} from "@/features/notifications/server/actions";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function PushToggle({ publicKey }: { publicKey: string }) {
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    setSupported(true);
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setEnabled(!!sub))
      .catch(() => {});
  }, []);

  if (!publicKey || !supported) return null;

  function toggle() {
    setError(null);
    startTransition(async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js");
        const existing = await reg.pushManager.getSubscription();
        if (enabled) {
          if (existing) {
            await unsubscribePushAction(existing.endpoint);
            await existing.unsubscribe();
          }
          setEnabled(false);
          return;
        }
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setError("ブラウザの通知が許可されていません。ブラウザの設定をご確認ください。");
          return;
        }
        const sub =
          existing ??
          (await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey),
          }));
        const json = sub.toJSON();
        const res = await subscribePushAction({
          endpoint: json.endpoint,
          keys: json.keys,
        });
        if (!res.ok) {
          setError("プッシュ通知の登録に失敗しました。");
          return;
        }
        setEnabled(true);
      } catch {
        setError("プッシュ通知の設定に失敗しました。");
      }
    });
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 flex items-center gap-3">
      <BellRing className="w-5 h-5 text-emerald-700 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-slate-900">この端末でプッシュ通知を受け取る</p>
        {error && (
          <p role="alert" className="text-xs text-rose-600">
            {error}
          </p>
        )}
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={toggle}
        className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold disabled:opacity-60 transition"
      >
        {enabled ? "OFFにする" : "ONにする"}
      </button>
    </div>
  );
}
