// 大会日程・要項一覧ページ（URL: /tournaments）。
// サーバーコンポーネント。セッション検証 → 大会一覧と申込状況を取得し、
// クライアントコンポーネント（TournamentSchedule）へ表示用 DTO を渡す。
//
// 元モック: tests/schedule.html（データはベタ打ち）を、
// 実 DB（tournaments / entries / waitlists）に接続した本番実装へ置き換えたもの。

import { redirect } from "next/navigation";
import { listTournamentCards } from "@/features/tournaments/server/tournamentCards";
import { db } from "@/lib/db";
import { createDataRepository } from "@/features/data/server/dataRepository";
import { getEntryViewer } from "@/features/entries/server/entryViewData";
import { TournamentSchedule } from "@/features/tournaments/components/TournamentSchedule";
import { getUnreadCountSynced } from "@/features/notifications/server/inboxService";

const dataRepo = createDataRepository(db);

export default async function TournamentsPage({
  searchParams,
}: {
  searchParams: Promise<{ editEntry?: string }>;
}) {
  // 通知ページからの遷移時: 指定エントリーのメンバー変更モーダルを開く。
  const { editEntry } = await searchParams;
  // ログイン必須。
  const viewer = await getEntryViewer();
  if (!viewer) redirect("/login");

  const cards = listTournamentCards(viewer);

  // 出場済みの大会数（KPIカード用）。今季 = 今年（JST）に開催された大会。
  const thisYear = Number(new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 4));
  const participation = {
    season: dataRepo.listParticipations(viewer.userId, { year: thisYear, limit: 1 }).total,
    total: dataRepo.listParticipations(viewer.userId, { limit: 1 }).total,
  };

  return (
    <TournamentSchedule
      tournaments={cards}
      viewer={viewer}
      participation={participation}
      unreadNotifications={getUnreadCountSynced(viewer.userId)}
      initialEditEntryId={typeof editEntry === "string" ? editEntry : null}
    />
  );
}
