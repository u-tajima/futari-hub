# Futari Hub（夫婦向け情報共有Webアプリ / LINE LIFF対応）

夫婦2人専用のクローズドな情報共有Webアプリです。詳細仕様は [SPEC.md](./SPEC.md) を参照してください。

## 含まれる構成

- **フロントエンド (`src/`)**: Vite + React + TypeScript + Tailwind CSS（モバイルファースト 480px 基準、`100dvh`・セーフエリア対応、絵文字不使用）
- **Supabase マイグレーション (`supabase/migrations/`)**: 全テーブル定義、夫婦2名上限トリガー、Row Level Security (RLS)、Realtime Publication
- **Supabase Edge Functions (`supabase/functions/`)**:
  - `ingest-email-transaction`: GASからの速報メールWebhookを受信し `provisional` 仮計上登録
  - `line-notify`: 手動通知および毎朝8時の定時ダイジェスト通知（LINE Messaging API）
- **Google Apps Script (`gas/mail-ingestor.gs`)**: Gmail特定ラベルの未読速報メールを解析し Edge Function へPOST

## ローカル起動

```bash
npm install
npm run dev
```

`.env` 未設定時は自動でローカルデモモード（`localStorage` 永続化）で起動し、全機能（クイックステータス、予定CRUD、買い物/家事/手続き、立替テンキー入力、自動精算、CSV突合プレビュー、ペアリング画面、パートナー視点切替）をそのまま体験できます。

## 本番接続（Supabase + LINE LIFF）

1. `.env.example` を `.env` にコピーし、`VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` / `VITE_LIFF_ID` を設定
2. `supabase/migrations/20261225000001_initial_schema.sql` を Supabase に適用
3. `supabase/functions/` の2つの Edge Functions をデプロイし Secrets（`GAS_WEBHOOK_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN`, `CRON_SECRET`）を設定
4. `gas/mail-ingestor.gs` を Google Apps Script に貼り付けてトリガー設定
