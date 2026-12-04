// アプリ全体で共有する SQLite データベースクライアント。
//
// 本来は docs のとおり Supabase(PostgreSQL) を採用する想定だが、
// この環境ではネイティブビルド(better-sqlite3)が使えないため、
// Node.js 24 標準搭載の `node:sqlite` を用いてローカルファイルに永続化する。
// これにより「新規登録した情報がDBに保存される」実務要件を追加依存なしで満たす。
//
// スキーマは docs/db-schema.md の各テーブル定義
// （users + teams/team_members/tournaments/entries/entry_members/
//   waitlists/cancellations/notification_logs）に準拠。
// （+ requirements-detail-user.md 1.4 のアカウントロック用カラム）

import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import fs from "node:fs";

// DB ファイルの既定の保存先。プロジェクト直下の data/gran.db に置く。
// 環境変数 GRAN_DB_PATH で差し替えられる（単体テストでは ":memory:" を指定し、
// 開発用の data/gran.db に触れないようにする。vitest.config.ts で設定）。
const DEFAULT_DB_PATH = path.join(process.cwd(), "data", "gran.db");
const IN_MEMORY = ":memory:";

// 現在日時を日本標準時（JST, UTC+9）で返す SQLite の式。
// SQLite の datetime('now') は UTC を返すため、+9時間して JST に補正する。
// 本アプリは日本国内の大会運営専用であり、保存値をそのまま日本時間として扱う。
// （将来 Supabase(PostgreSQL, TIMESTAMPTZ) へ移行する際は UTC 保存へ見直す）
export const NOW_JST = "datetime('now', '+9 hours')";

// Next.js の dev では module が複数回評価されうるため、
// グローバルに一度だけ生成したインスタンスを使い回す（コネクション多重生成の防止）。
declare global {
  // eslint-disable-next-line no-var
  var __granDb: DatabaseSync | undefined;
}

/**
 * 指定パスの SQLite DB を開き、スキーマを（冪等に）適用して返す。
 * filePath に ":memory:" を渡すとインメモリDBになる（単体テスト用。呼ぶたびに独立したDB）。
 */
export function openDatabase(
  filePath: string = process.env.GRAN_DB_PATH || DEFAULT_DB_PATH,
): DatabaseSync {
  const inMemory = filePath === IN_MEMORY;

  // 保存先ディレクトリが無ければ作成する（インメモリでは不要）。
  if (!inMemory) {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(filePath);

  // 外部キー制約を有効化し、書き込み耐性の高い WAL モードにする。
  // 並行プロセス（ビルド時の複数ワーカー等）による書き込み競合を待機で吸収する。
  // （インメモリDBは WAL を使えないため設定しない）
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");
  if (!inMemory) {
    db.exec("PRAGMA journal_mode = WAL;");
  }

  return applySchema(db);
}

/**
 * スキーマを冪等に適用する（CREATE IF NOT EXISTS / ensureColumn / 条件付き移行のみ）。
 * dev ではキャッシュ済み接続にも再適用し、サーバー再起動なしでテーブル追加を反映する。
 */
export function applySchema(db: DatabaseSync): DatabaseSync {
  // users テーブル（db-schema.md 3.1 準拠）。
  // ENUM は SQLite に無いため CHECK 制約で表現する。
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id                    TEXT    PRIMARY KEY,
      login_id              TEXT    NOT NULL UNIQUE,
      email                 TEXT    NOT NULL UNIQUE,
      password_hash         TEXT    NOT NULL,
      role                  TEXT    NOT NULL DEFAULT 'USER'
                              CHECK (role IN ('ADMIN','OPERATOR','LEADER','USER')),
      is_admin              INTEGER NOT NULL DEFAULT 0,
      status                TEXT    NOT NULL DEFAULT 'ACTIVE'
                              CHECK (status IN ('ACTIVE','SUSPENDED','PROVISIONAL')),
      is_initial_login      INTEGER NOT NULL DEFAULT 0,
      real_name             TEXT    NOT NULL,
      kana_name             TEXT    NOT NULL,
      nickname              TEXT    NOT NULL,
      avatar_url            TEXT,
      gender                TEXT    CHECK (gender IN ('MALE','FEMALE','OTHER')),
      birth_date            TEXT,
      phone_number          TEXT,
      declared_class        TEXT    CHECK (declared_class IN ('A','AB','B','BC','C','CD','D','DE')),
      gran_level            INTEGER NOT NULL DEFAULT 100
                              CHECK (gran_level BETWEEN 100 AND 999),
      is_level_calibrated   INTEGER NOT NULL DEFAULT 0,
      rated_match_count     INTEGER NOT NULL DEFAULT 0,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until          TEXT,
      last_login_at         TEXT,
      created_at            TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours')),
      updated_at            TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);

  // 検索用インデックス（db-schema.md 4 準拠の一部）。
  db.exec("CREATE INDEX IF NOT EXISTS idx_users_gran_level ON users(gran_level DESC);");

  // ------------------------------------------------------------------
  // チーム・大会・エントリー系テーブル（db-schema.md 3.2〜3.12 準拠）。
  // ENUM は SQLite に無いため CHECK 制約で表現する。
  // 日時は users テーブル同様 JST 保存（アプリ側で NOW_JST を明示書き込み）。
  // ------------------------------------------------------------------

  // teams（チーム基本情報 / db-schema.md 3.2）。
  // leader_user_id は UNIQUE 制約で「1ユーザー1代表」をDB保証する。
  db.exec(`
    CREATE TABLE IF NOT EXISTS teams (
      id             TEXT PRIMARY KEY,
      name           TEXT NOT NULL,
      avatar_url     TEXT,
      leader_user_id TEXT NOT NULL UNIQUE
                       REFERENCES users(id) ON DELETE CASCADE,
      created_at     TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
      updated_at     TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);

  // team_members（チーム所属メンバー構成 / db-schema.md 3.3）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS team_members (
      id        TEXT PRIMARY KEY,
      team_id   TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
      UNIQUE (team_id, user_id)
    );
  `);

  // tournaments（大会要項・管理情報 / db-schema.md 3.4）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS tournaments (
      id              TEXT    PRIMARY KEY,
      title           TEXT    NOT NULL,
      category        TEXT    NOT NULL
                        CHECK (category IN ('MEN_TEAM','WOMEN_TEAM','MIX_TEAM','SINGLES','DOUBLES')),
      tier            TEXT    NOT NULL
                        CHECK (tier IN ('A','AB','B','BC','C','CD','D','DE')),
      event_date      TEXT    NOT NULL,
      start_time      TEXT    NOT NULL,
      end_time        TEXT,
      venue           TEXT    NOT NULL,
      court_info      TEXT,
      image_url       TEXT,
      description     TEXT,
      capacity        INTEGER NOT NULL,
      team_size_min   INTEGER,
      team_size_max   INTEGER,
      entry_fee       INTEGER NOT NULL,
      status          TEXT    NOT NULL DEFAULT 'DRAFT'
                        CHECK (status IN ('DRAFT','UPCOMING','OPEN','CLOSED','FINISHED','CANCELLED')),
      entry_start_at  TEXT    NOT NULL,
      entry_end_at    TEXT    NOT NULL,
      copy_from_id    TEXT    REFERENCES tournaments(id),
      alert_threshold INTEGER,
      draw_pdf_url    TEXT,
      created_at      TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours')),
      updated_at      TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);

  // entries（大会エントリー基本情報 / db-schema.md 3.5）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS entries (
      id            TEXT    PRIMARY KEY,
      tournament_id TEXT    NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      user_id       TEXT    NOT NULL REFERENCES users(id),
      team_id       TEXT    REFERENCES teams(id),
      category      TEXT    NOT NULL
                      CHECK (category IN ('MEN_TEAM','WOMEN_TEAM','MIX_TEAM','SINGLES','DOUBLES')),
      status        TEXT    NOT NULL DEFAULT 'CONFIRMED'
                      CHECK (status IN ('CONFIRMED','WAITING','CANCELLED','ATTENDED')),
      is_proxy      INTEGER NOT NULL DEFAULT 0,
      applied_at    TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours')),
      created_at    TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours')),
      updated_at    TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);

  // entry_members（エントリー参加メンバー構成 / db-schema.md 3.6）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS entry_members (
      id          TEXT    PRIMARY KEY,
      entry_id    TEXT    NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      member_type TEXT    NOT NULL
                    CHECK (member_type IN ('REGISTERED','GUEST','PENDING')),
      user_id     TEXT    REFERENCES users(id),
      guest_name  TEXT,
      is_pending  INTEGER NOT NULL DEFAULT 0,
      order_no    INTEGER NOT NULL,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours')),
      updated_at  TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);

  // waitlists（キャンセル待ちキュー管理 / db-schema.md 3.7）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS waitlists (
      id              TEXT    PRIMARY KEY,
      tournament_id   TEXT    NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      user_id         TEXT    NOT NULL REFERENCES users(id),
      team_id         TEXT    REFERENCES teams(id),
      queue_number    INTEGER NOT NULL,
      status          TEXT    NOT NULL DEFAULT 'WAITING'
                        CHECK (status IN ('WAITING','OFFERED','ACCEPTED','DECLINED','EXPIRED')),
      offered_at      TEXT,
      accept_deadline TEXT,
      created_at      TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours')),
      updated_at      TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);

  // cancellations（キャンセル・精算管理 / db-schema.md 3.8）。
  // entry_id は UNIQUE 制約で「1エントリー1キャンセル」を保証する。
  db.exec(`
    CREATE TABLE IF NOT EXISTS cancellations (
      id           TEXT    PRIMARY KEY,
      entry_id     TEXT    NOT NULL UNIQUE REFERENCES entries(id) ON DELETE CASCADE,
      cancelled_at TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours')),
      days_before  INTEGER NOT NULL,
      fee_rate     INTEGER NOT NULL CHECK (fee_rate IN (0, 50, 100)),
      fee_amount   INTEGER NOT NULL,
      is_paid      INTEGER NOT NULL DEFAULT 0,
      admin_status TEXT    NOT NULL DEFAULT 'NOT_REQUIRED'
                     CHECK (admin_status IN ('NOT_REQUIRED','UNCONTACTED','IN_CONSULTATION','PAID_CONFIRMED','WAIVED')),
      admin_notes  TEXT,
      created_at   TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours')),
      updated_at   TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);

  // notification_logs（通知・配信ログ / db-schema.md 3.12）。
  // 本実装では通知の実送信は行わず、このログへの記録のみ（スタブ）とする。
  db.exec(`
    CREATE TABLE IF NOT EXISTS notification_logs (
      id              TEXT PRIMARY KEY,
      delivery_type   TEXT NOT NULL
                        CHECK (delivery_type IN (
                          'ENTRY_CONFIRMED','CANCEL_FREE','CANCEL_PAID_USER','CANCEL_PAID_ADMIN',
                          'WAITLIST_OFFER','REMINDER_10DAYS','CAPACITY_ALERT','URGENT_BROADCAST',
                          'TOURNAMENT_CANCELLED'
                        )),
      user_id         TEXT REFERENCES users(id),
      recipient_email TEXT,
      tournament_id   TEXT REFERENCES tournaments(id),
      entry_id        TEXT REFERENCES entries(id),
      message_payload TEXT NOT NULL,
      status          TEXT NOT NULL DEFAULT 'SUCCESS'
                        CHECK (status IN ('SUCCESS','FAILED')),
      error_message   TEXT,
      sent_at         TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);

  // インデックス（db-schema.md 4 準拠）。
  db.exec("CREATE INDEX IF NOT EXISTS idx_tournaments_date_status ON tournaments(event_date ASC, status);");
  db.exec("CREATE INDEX IF NOT EXISTS idx_entries_tournament_status ON entries(tournament_id, status);");
  db.exec("CREATE INDEX IF NOT EXISTS idx_entries_user ON entries(user_id, applied_at DESC);");
  db.exec("CREATE INDEX IF NOT EXISTS idx_entry_members_pending ON entry_members(is_pending) WHERE is_pending = 1;");
  db.exec("CREATE INDEX IF NOT EXISTS idx_waitlists_queue ON waitlists(tournament_id, status, queue_number ASC);");
  db.exec("CREATE INDEX IF NOT EXISTS idx_cancellations_admin_alert ON cancellations(admin_status) WHERE is_paid = 1 AND admin_status IN ('UNCONTACTED', 'IN_CONSULTATION');");

  // ------------------------------------------------------------------
  // データタブ再構成用スキーマ（data-tab-restructure design.md "Data Models"）。
  // 既存DBには CREATE TABLE IF NOT EXISTS でカラムが追加されないため、
  // ensureColumn で存在確認してから ALTER TABLE ADD COLUMN する（冪等）。
  // ------------------------------------------------------------------
  const ensureColumn = (table: string, column: string, ddl: string): void => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
    }
  };

  // tournament_series（大会シリーズ）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS tournament_series (
      id   TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE
    );
  `);

  // tournaments への列追加（すべて NULL 許容）。
  ensureColumn(
    "tournaments",
    "surface",
    "TEXT CHECK (surface IN ('HARD','CLAY','ARTIFICIAL_GRASS','OTHER'))",
  );
  ensureColumn("tournaments", "series_id", "TEXT REFERENCES tournament_series(id)");
  // 略称（カレンダー等の省スペース表示用。NULL の場合は title を表示する）。
  ensureColumn("tournaments", "short_title", "TEXT");
  ensureColumn(
    "tournaments",
    "gender_division",
    "TEXT CHECK (gender_division IN ('MEN','WOMEN','MIXED'))",
  );

  // 団体戦の gender_division を category から補完する（冪等。NULL の行のみ対象）。
  // SINGLES / DOUBLES は category から判別できないため補完しない。
  db.exec(`
    UPDATE tournaments
       SET gender_division = CASE category
             WHEN 'MEN_TEAM'   THEN 'MEN'
             WHEN 'WOMEN_TEAM' THEN 'WOMEN'
             WHEN 'MIX_TEAM'   THEN 'MIXED'
           END
     WHERE gender_division IS NULL
       AND category IN ('MEN_TEAM','WOMEN_TEAM','MIX_TEAM');
  `);

  // tournament_matches（試合 / db-schema.md 3.9 準拠）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS tournament_matches (
      id              TEXT PRIMARY KEY,
      tournament_id   TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      round_number    INTEGER NOT NULL,
      match_number    INTEGER NOT NULL,
      court_name      TEXT,
      entry1_id       TEXT REFERENCES entries(id),
      entry2_id       TEXT REFERENCES entries(id),
      winner_entry_id TEXT REFERENCES entries(id),
      score_detail    TEXT,
      match_status    TEXT NOT NULL DEFAULT 'READY'
                        CHECK (match_status IN ('READY','PLAYING','FINISHED')),
      next_match_id   TEXT REFERENCES tournament_matches(id),
      created_at      TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
      updated_at      TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);

  // tournament_results（大会結果・GRANレベル変動 / db-schema.md 3.10 準拠、ユーザー単位）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS tournament_results (
      id              TEXT PRIMARY KEY,
      tournament_id   TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      team_id         TEXT REFERENCES teams(id),
      user_id         TEXT NOT NULL REFERENCES users(id),
      rank_type       TEXT NOT NULL
                        CHECK (rank_type IN ('PARTICIPATED','L2_WINNER','T1_RUNNER_UP','T1_WINNER')),
      awarded_points  INTEGER,
      pre_gran_level  INTEGER NOT NULL,
      gran_level_diff INTEGER NOT NULL,
      post_gran_level INTEGER NOT NULL,
      recorded_at     TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
      UNIQUE (tournament_id, user_id)
    );
  `);

  // inbox_notifications（アプリ内通知 / 通知ページ用の受信箱）。
  // notification_logs は配信ログ（監査用）、こちらはユーザーに見せる通知本体。
  // dedupe_key の UNIQUE 制約で、リマインド等の重複生成を DB 側で防ぐ。
  db.exec(`
    CREATE TABLE IF NOT EXISTS inbox_notifications (
      id            TEXT    PRIMARY KEY,
      user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind          TEXT    NOT NULL
                      CHECK (kind IN ('REMINDER_7DAYS','MEMBER_ASSIGN','TEAM_INVITE','ANNOUNCEMENT','URGENT','WAITLIST_OFFER','ENTRY_CONFIRMED','ENTRY_CANCELLED')),
      tournament_id TEXT    REFERENCES tournaments(id) ON DELETE CASCADE,
      entry_id      TEXT    REFERENCES entries(id) ON DELETE CASCADE,
      title         TEXT    NOT NULL,
      body          TEXT    NOT NULL,
      dedupe_key    TEXT    NOT NULL UNIQUE,
      is_read       INTEGER NOT NULL DEFAULT 0,
      is_resolved   INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours')),
      ref_id        TEXT
    );
  `);

  // 既存DBの inbox_notifications は kind の CHECK に 'WAITLIST_OFFER' 等が無く、ref_id 列も無い。
  // SQLite は CHECK を ALTER で変更できないため、テーブルを作り直してデータを移す（冪等）。
  const inboxDef = (
    db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'inbox_notifications'")
      .get() as { sql: string } | undefined
  )?.sql;
  if (inboxDef && !inboxDef.includes("ENTRY_CANCELLED")) {
    db.exec("BEGIN");
    try {
      // 旧テーブルに ref_id 列が無い場合は NULL で移す。
      const hasRefId = (db.prepare("PRAGMA table_info(inbox_notifications)").all() as Array<{ name: string }>).some((col) => col.name === "ref_id");
      const refExpr = hasRefId ? "ref_id" : "NULL";
      db.exec("ALTER TABLE inbox_notifications RENAME TO inbox_notifications_old;");
      db.exec("DROP INDEX IF EXISTS idx_inbox_notifications_user;");
      db.exec(`
        CREATE TABLE inbox_notifications (
          id            TEXT    PRIMARY KEY,
          user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          kind          TEXT    NOT NULL
                          CHECK (kind IN ('REMINDER_7DAYS','MEMBER_ASSIGN','TEAM_INVITE','ANNOUNCEMENT','URGENT','WAITLIST_OFFER','ENTRY_CONFIRMED','ENTRY_CANCELLED')),
          tournament_id TEXT    REFERENCES tournaments(id) ON DELETE CASCADE,
          entry_id      TEXT    REFERENCES entries(id) ON DELETE CASCADE,
          title         TEXT    NOT NULL,
          body          TEXT    NOT NULL,
          dedupe_key    TEXT    NOT NULL UNIQUE,
          is_read       INTEGER NOT NULL DEFAULT 0,
          is_resolved   INTEGER NOT NULL DEFAULT 0,
          created_at    TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours')),
          ref_id        TEXT
        );
      `);
      db.exec(`
        INSERT INTO inbox_notifications
          (id, user_id, kind, tournament_id, entry_id, title, body, dedupe_key, is_read, is_resolved, created_at, ref_id)
        SELECT id, user_id, kind, tournament_id, entry_id, title, body, dedupe_key, is_read, is_resolved, created_at, ${refExpr}
          FROM inbox_notifications_old;
      `);
      db.exec("DROP TABLE inbox_notifications_old;");
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  db.exec("CREATE INDEX IF NOT EXISTS idx_inbox_notifications_user ON inbox_notifications(user_id, created_at DESC);");
  // push_subscriptions（Webプッシュの購読情報。端末（endpoint）ごとに1行）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint   TEXT NOT NULL UNIQUE,
      p256dh     TEXT NOT NULL,
      auth       TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);
  db.exec("CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);");

  // admin_announcements（運営からのお知らせ・緊急連絡の送信履歴）。
  // 受信者ごとの本体は inbox_notifications(kind = ANNOUNCEMENT / URGENT) に展開される。
  // tournament_id が NULL のときは全ユーザー宛て。
  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_announcements (
      id              TEXT    PRIMARY KEY,
      title           TEXT    NOT NULL,
      body            TEXT    NOT NULL,
      is_urgent       INTEGER NOT NULL DEFAULT 0,
      tournament_id   TEXT    REFERENCES tournaments(id) ON DELETE SET NULL,
      created_by      TEXT    REFERENCES users(id) ON DELETE SET NULL,
      recipient_count INTEGER NOT NULL DEFAULT 0,
      created_at      TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);

  // team_invitations（代表者からユーザーへのチーム招待）。
  // 招待されたユーザーが通知ページで承諾すると team_members に追加される。
  db.exec(`
    CREATE TABLE IF NOT EXISTS team_invitations (
      id          TEXT PRIMARY KEY,
      team_id     TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status      TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING','ACCEPTED','DECLINED','CANCELLED')),
      created_at  TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
      resolved_at TEXT
    );
  `);
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS uq_team_invitation_pending ON team_invitations(team_id, user_id) WHERE status = 'PENDING';");
  db.exec("CREATE INDEX IF NOT EXISTS idx_team_invitations_user ON team_invitations(user_id, status);");
  // user_settings（アプリ設定：通知・文字サイズ・カラーモード）。
  // 行が無いユーザーは既定値（全通知ON / 標準 / 端末連動）として扱う。
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_settings (
      user_id                TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      notify_reminder        INTEGER NOT NULL DEFAULT 1,
      notify_member_assign   INTEGER NOT NULL DEFAULT 1,
      font_size              TEXT    NOT NULL DEFAULT 'MEDIUM'
                               CHECK (font_size IN ('SMALL','MEDIUM','LARGE')),
      color_mode             TEXT    NOT NULL DEFAULT 'SYSTEM'
                               CHECK (color_mode IN ('LIGHT','DARK','SYSTEM')),
      updated_at             TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);
  // topics（ホーム画面のトピックス）。画像は保存キーのみ持つ（imageStorage 参照）。
  // 管理者画面（今後設計）から追加・並び替え・公開切替を行う想定。
  db.exec(`
    CREATE TABLE IF NOT EXISTS topics (
      id          TEXT    PRIMARY KEY,
      title       TEXT    NOT NULL,
      image_key   TEXT    NOT NULL,
      link_url    TEXT,
      sort_order  INTEGER NOT NULL DEFAULT 0,
      is_published INTEGER NOT NULL DEFAULT 1,
      publish_from TEXT,
      publish_until TEXT,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours')),
      updated_at  TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);
  // 論理削除用（NULL=有効）。既存DBへも冪等に追加する。
  ensureColumn("topics", "deleted_at", "TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS idx_topics_publish ON topics(is_published, sort_order);");
  // 本文（任意・プレーンテキスト）。既存DBへも冪等に追加する。
  ensureColumn("topics", "body", "TEXT");
  // 複数画像。先頭（sort_order 最小）がカバー画像。topics.image_key はカバー画像キーの複製として同期保持する。
  db.exec(`
    CREATE TABLE IF NOT EXISTS topic_images (
      id         TEXT    PRIMARY KEY,
      topic_id   TEXT    NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
      image_key  TEXT    NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT    NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
  `);
  // 既存トピックスの画像を topic_images へ移行する（未移行のトピックスのみ）。
  db.exec(`
    INSERT INTO topic_images (id, topic_id, image_key, sort_order)
    SELECT lower(hex(randomblob(16))), t.id, t.image_key, 0 FROM topics t
     WHERE t.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM topic_images i WHERE i.topic_id = t.id);
  `);

  // ------------------------------------------------------------------
  // 管理者向け大会管理（admin-tournament-management design.md "Data Models"）。
  // ------------------------------------------------------------------
  ensureColumn("tournaments", "prize", "TEXT");
  ensureColumn(
    "entries",
    "payment_status",
    "TEXT NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID','PAID','REFUNDED'))",
  );
  ensureColumn("entries", "paid_at", "TEXT");

  // 入金ステータス変更履歴。
  db.exec(`
    CREATE TABLE IF NOT EXISTS entry_payment_logs (
      id          TEXT PRIMARY KEY,
      entry_id    TEXT NOT NULL REFERENCES entries(id),
      from_status TEXT NOT NULL,
      to_status   TEXT NOT NULL,
      changed_by  TEXT NOT NULL REFERENCES users(id),
      changed_at  TEXT NOT NULL
    );
  `);
  db.exec("CREATE INDEX IF NOT EXISTS idx_entry_payment_logs_entry ON entry_payment_logs(entry_id, changed_at DESC);");
  db.exec("CREATE INDEX IF NOT EXISTS idx_entries_tournament_payment ON entries(tournament_id, payment_status);");

  // 既存DBの notification_logs は delivery_type の CHECK に 'TOURNAMENT_CANCELLED' が無い。
  // 未対応の場合のみ、改名→再作成→全列コピー→旧テーブル削除で移行する（冪等）。
  const notifLogDef = (
    db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notification_logs'")
      .get() as { sql: string } | undefined
  )?.sql;
  if (notifLogDef && !notifLogDef.includes("TOURNAMENT_CANCELLED")) {
    db.exec("BEGIN");
    try {
      db.exec("ALTER TABLE notification_logs RENAME TO notification_logs_old;");
      db.exec(`
        CREATE TABLE notification_logs (
          id              TEXT PRIMARY KEY,
          delivery_type   TEXT NOT NULL
                            CHECK (delivery_type IN (
                              'ENTRY_CONFIRMED','CANCEL_FREE','CANCEL_PAID_USER','CANCEL_PAID_ADMIN',
                              'WAITLIST_OFFER','REMINDER_10DAYS','CAPACITY_ALERT','URGENT_BROADCAST',
                              'TOURNAMENT_CANCELLED'
                            )),
          user_id         TEXT REFERENCES users(id),
          recipient_email TEXT,
          tournament_id   TEXT REFERENCES tournaments(id),
          entry_id        TEXT REFERENCES entries(id),
          message_payload TEXT NOT NULL,
          status          TEXT NOT NULL DEFAULT 'SUCCESS'
                            CHECK (status IN ('SUCCESS','FAILED')),
          error_message   TEXT,
          sent_at         TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
        );
      `);
      db.exec(`
        INSERT INTO notification_logs
          (id, delivery_type, user_id, recipient_email, tournament_id, entry_id,
           message_payload, status, error_message, sent_at)
        SELECT id, delivery_type, user_id, recipient_email, tournament_id, entry_id,
               message_payload, status, error_message, sent_at
          FROM notification_logs_old;
      `);
      db.exec("DROP TABLE notification_logs_old;");
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }

  // ------------------------------------------------------------------
  // ユーザ・チーム管理（user-team-management design.md "Data Models"）。
  // ------------------------------------------------------------------
  // セッション無効化用の版数（既存行は 0）。
  ensureColumn("users", "session_version", "INTEGER NOT NULL DEFAULT 0");

  // 管理者操作の監査ログ。target_id に FK は付けない（削除・解散後もログを残すため）。
  // created_at は DEFAULT なし。アプリ側で JST の日時を明示して書き込む。
  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_account_logs (
      id               TEXT PRIMARY KEY,
      action           TEXT NOT NULL CHECK (length(action) <= 50),
      target_type      TEXT NOT NULL CHECK (target_type IN ('USER','TEAM')),
      target_id        TEXT NOT NULL,
      operator_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      detail           TEXT CHECK (detail IS NULL OR length(detail) <= 2000),
      created_at       TEXT NOT NULL
    );
  `);
  db.exec("CREATE INDEX IF NOT EXISTS idx_admin_account_logs_target ON admin_account_logs(target_type, target_id, created_at DESC);");

  // ※ チーム参加リクエスト（team_join_requests）は機能廃止。参加は代表者からの招待のみ。
  //   既存DBに残っているテーブルは削除せずそのまま残す（データ削除を伴うため）。
  db.exec("CREATE INDEX IF NOT EXISTS idx_entry_members_user ON entry_members(user_id, entry_id);");
  db.exec("CREATE INDEX IF NOT EXISTS idx_results_user_recorded ON tournament_results(user_id, recorded_at DESC);");
  db.exec("CREATE INDEX IF NOT EXISTS idx_matches_entry1 ON tournament_matches(entry1_id);");
  db.exec("CREATE INDEX IF NOT EXISTS idx_matches_entry2 ON tournament_matches(entry2_id);");

  return db;
}

// 既存インスタンスがあれば再利用、無ければ生成する。
// キャッシュ済み接続（dev の HMR で再評価された場合）にも最新スキーマを適用する。
export const db: DatabaseSync = globalThis.__granDb
  ? applySchema(globalThis.__granDb)
  : openDatabase();

if (process.env.NODE_ENV !== "production") {
  globalThis.__granDb = db;
}
