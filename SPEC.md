# 夫婦向け情報共有Webアプリ（LINE LIFF対応）仕様書

## 1. プロジェクト概要

夫婦2人専用のクローズドな情報共有Webアプリ（アプリ名: **Futari Hub**）。LINE（LIFF）からシームレスに起動でき、「予定」「家計（立替・現金・自動取込明細）」「タスク」を一元管理することで、日々の連絡コストと精算の摩擦を減らす。

### コアコンセプト
- **LINEネイティブ体験**: LINEリッチメニューから1タップ起動、LINEアカウントで自動ログイン。
- **入力負荷の最小化**: 共通口座はリンク集に割り切り、立替・現金は3タップで記録。カード・銀行の速報通知メールは「店名なし・仮計上」で自動取り込みし、後からCSVインポートで確定・補完する。

---

## 2. 技術スタック・アーキテクチャ

| レイヤー | 採用技術 | 備考 |
|---|---|---|
| フロントエンド | React (Vite + TypeScript) + Tailwind CSS | モバイルファースト設計（最大幅 480px 基準） |
| LINE連携 | LINE LIFF SDK / LINE Messaging API | 自動ログイン（userId取得）、プッシュ通知 |
| バックエンド / DB | Supabase (PostgreSQL + Auth + Edge Functions) | Realtime同期、Row Level Security (RLS) で2人専用に制限 |
| メール自動取込 | Google Apps Script (GAS) | Gmail特定ラベルの未読メールを定期解析し、Supabase APIへPOST |
| ホスティング | Vercel または Cloudflare Pages | HTTPS必須（LIFF要件） |

---

## 3. 機能要件

### 3.1 認証・ペアリング
- LIFF起動時にLINEの `userId` / 表示名 / アイコンを取得し、Supabase上のユーザーと紐づけ。
- 初回のみ「グループ作成」または「招待コード入力」で2人を同一 `household_id` に所属させる。
- 開発・単体プレビュー向けに、Supabase/LIFF 未設定環境でも全機能を体験・検証できるローカルデモモードを備える。

### 3.2 ホーム（ダッシュボード）
- 今日の予定（カレンダーから当日分を抽出）
- クイックステータス: 当日の「夕飯いる/いらない」「帰宅予定」をワンタップ切替・表示
- 未完了の買い物・期限間近タスク
- 今月の立替精算サマリー（現在の差額のみシンプルに表示）

### 3.3 カレンダー（予定共有）
- 月表示 / 週表示の切り替え。
- 予定の所有者ラベル：「自分」「相手」「ふたり」の3色で色分け。
- 繰り返し設定（毎週・毎月・毎年）、メモ欄（URLリンク化対応）。
- 期限付きタスク（タスク機能側）をカレンダー上に自動オーバーレイ表示。

### 3.4 家計簿（共通口座リンク ＋ 立替・現金 ＋ 仮計上＆CSV確定）

#### A. 共通口座ショートカット
- 共通銀行口座・共通クレジットカードのWeb明細へ飛ぶリンクボタンを上部に配置。
- 月1回、手動で「共通口座残高」を記録できる簡易メモ欄。

#### B. 立替・現金のクイック入力
- 入力項目：金額（テンキー）、支払者（自分 / 相手 / 共通）、用途・メモ、カテゴリ、負担割合（デフォルト50:50、任意で100:0や傾斜変更可）。
- 精算機能: 未精算の立替額を自動集計し、「AからBへ〇〇円（または共通口座から各自へ〇〇円）」を算出。ワンタップで「精算済み」フラグを一括更新し、精算履歴として保存。

#### C. 通知メール自動取込（仮計上）
- GASからWebhook（Supabase Edge Function）経由で明細を登録。
- 登録時のステータスは `provisional`（仮計上）とする。
- 店名が空（または「Visa加盟店」等）のまま登録を許容し、UI上で「仮」バッジを表示して後から手動編集も可能にする。

#### D. CSVインポートによる上書き・突合（更新）機能
銀行・カード会社からダウンロードした確定明細CSVをアップロードし、仮計上データを確定データへ更新する。
- **対応形式**: Shift-JIS / UTF-8 自動判定。主要なカード・銀行（三井住友カード、JCB、住信SBIネット銀行など）の列マッピングプリセット＋カスタム列指定。
- **突合（マッチング）ロジック**:
  - CSVの各行（利用日・確定金額・利用店名）に対し、DB内の `status = 'provisional'` のレコードを検索。
  - 一致条件: 「金額が完全一致」かつ「日付の差が ±3日以内」（カード速報と確定日のズレを吸収）。
  - 複数候補がある場合は、日付が最も近い未マッチのレコードを優先。
- **更新処理（プレビュー確認画面を挟む）**:
  - **マッチあり**: 既存の仮計上レコードの `merchant_name`（店名）、`date`（確定日）、`status = 'confirmed'` を更新。ユーザーが既に手動で入力した `memo` や `category` は上書きせず保持する。
  - **マッチなし（新規）**: `status = 'confirmed'` として新規登録。
  - **重複防止**: 既に `confirmed` になっている同一データ（日付・金額・店名・ソースが一致するハッシュ値 `import_hash`）はスキップ。

### 3.5 タスク管理
3つのタブで管理：
- **買い物リスト**: リアルタイム同期、チェックで完了、過去履歴からのワンタップ復活。
- **ルーティン家事**: 繰り返し設定、完了者・完了日時の履歴表示。
- **手続き・プロジェクト**: 期限日、担当者（自分/相手/未定）、サブタスク、URL添付。

### 3.6 LINE通知（Messaging API）
- 無料枠（月200通）に収めるため、通知は絞って実装。
- **定時通知**: 毎朝8時に「今日の予定＋期限間近のタスク」をまとめて送信。
- **手動通知**: アプリ内に「相手に通知する」ボタンを設置（買い物リスト更新時や精算完了時など、必要な時だけ押す）。

---

## 4. データモデル設計（主要テーブル）

```sql
-- 世帯（夫婦グループ）
households (
  id uuid primary key,
  invite_code text unique,
  shared_account_links jsonb,
  shared_balance_snapshots jsonb,
  created_at timestamptz
)

-- ユーザー
users (
  id uuid primary key,
  household_id uuid references households(id),
  line_user_id text unique not null,
  display_name text,
  avatar_url text
)

-- 予定・クイックステータス
events (
  id uuid primary key,
  household_id uuid references households(id),
  title text not null,
  owner_type text check (owner_type in ('me', 'partner', 'both')),
  created_by uuid references users(id),
  start_at timestamptz not null,
  end_at timestamptz,
  is_all_day boolean default false,
  recurrence_rule text,
  memo text
)

daily_statuses (
  id uuid primary key,
  household_id uuid references households(id),
  user_id uuid references users(id),
  target_date date not null,
  dinner_needed boolean,
  return_time text
)

-- 家計簿明細（立替・現金・自動取込・CSV確定を統一管理）
transactions (
  id uuid primary key,
  household_id uuid references households(id),
  date date not null,
  amount integer not null,
  merchant_name text,                 -- 仮計上時はNULLまたは「Visa加盟店」等
  category text,
  memo text,
  payer_type text check (payer_type in ('user', 'shared_account')),
  paid_by uuid references users(id),  -- 立替の場合の支払者
  split_ratio_me integer default 50,  -- 負担割合（0〜100）
  is_settled boolean default false,   -- 立替精算済みフラグ
  source text check (source in ('manual', 'email_auto', 'csv_import')),
  status text check (status in ('provisional', 'confirmed')) default 'confirmed',
  import_hash text unique,            -- CSV重複取込防止用ハッシュ
  created_at timestamptz,
  updated_at timestamptz
)

-- 精算履歴
settlements (
  id uuid primary key,
  household_id uuid references households(id),
  from_user_id uuid references users(id),
  to_user_id uuid references users(id),
  amount integer not null,
  transaction_count integer not null,
  note text,
  settled_at timestamptz
)

-- タスク
tasks (
  id uuid primary key,
  household_id uuid references households(id),
  list_type text check (list_type in ('shopping', 'routine', 'project')),
  title text not null,
  assignee_id uuid references users(id),
  due_date date,
  is_completed boolean default false,
  completed_by uuid references users(id),
  completed_at timestamptz,
  recurrence_rule text,
  subtasks jsonb,
  url text,
  memo text
)
```

---

## 5. 開発フェーズ（実装順序）

- **Phase 1（基盤 & MVP）**:
  - Vite + React + Tailwind + Supabase プロジェクト構築
  - LIFF認証とペアリング画面
  - カレンダー（予定CRUD）＋ 買い物リスト（リアルタイム同期）
- **Phase 2（家計簿コア）**:
  - 共通口座リンク設定 ＋ 立替・現金クイック入力 ＋ 自動精算ロジック
- **Phase 3（自動取込 & CSV突合）**:
  - GAS用Webhook（Supabase Edge Function）の作成と仮計上登録
  - CSVアップロード・パース・突合プレビュー・一括更新UIの実装
- **Phase 4（仕上げ）**:
  - ホーム画面（ダッシュボード）統合、クイックステータス、LINE定時通知
