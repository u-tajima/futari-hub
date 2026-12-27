# LINEミニアプリ 本番公開セットアップ手順（Futari Hub）

アプリ本体のコード（LIFF 認証・LINE ShareTargetPicker・外部ブラウザ遷移・Supabase リアルタイム同期・Edge Functions・GAS スクリプト）はすべて実装済みです。
以下の **4ステップ（約15分）** で、夫婦2人専用の **未認証 LINE ミニアプリ** として本番稼働できます。

---

## Step 1. Supabase プロジェクト作成と DB / Edge Functions 配置

1. [Supabase](https://supabase.com/) で新規プロジェクトを作成（リージョン: Tokyo 推奨）。
2. SQL Editor で `supabase/migrations/` 配下の SQL を番号順に実行：
   - `20261225000001_initial_schema.sql`
   - `20261227000001_google_cal_and_parties.sql`
   - `20261227000002_complete_miniapp_rpc.sql`
3. Supabase CLI で 4 つの Edge Functions をデプロイ：
   ```bash
   supabase link --project-ref <あなたのPROJECT_REF>
   supabase functions deploy line-auth --no-verify-jwt
   supabase functions deploy sync-google-calendar
   supabase functions deploy ingest-email-transaction --no-verify-jwt
   supabase functions deploy line-notify
   ```
4. Supabase Secrets を設定：
   ```bash
   supabase secrets set \
     LINE_CHANNEL_ID="<LINEミニアプリのチャネルID>" \
     LINE_AUTH_HMAC_SECRET="<任意の32文字以上のランダム文字列>" \
     LINE_CHANNEL_ACCESS_TOKEN="<LINE Messaging API チャネルアクセストークン>" \
     GAS_WEBHOOK_SECRET="<GASと共有する任意の秘密文字列>" \
     CRON_SECRET="<毎朝8時Cron用の任意の秘密文字列>"
   ```

---

## Step 2. LINE Developers で「未認証 LINE ミニアプリ」を作成

1. [LINE Developers Console](https://developers.line.biz/console/) でプロバイダーを作成。
2. **「LINEミニアプリ」チャネル** を新規作成（審査不要の **未認証** のままで OK）。
3. **ウェブアプリ設定** を開いて以下を入力：
   - **エンドポイントURL**: `https://u-tajima.github.io/futari-hub/`
   - **サイズ**: `Full`
   - **Scopes**: `openid`, `profile` を有効化
   - **ShareTargetPicker**: オン（LINEでパートナーを1タップ招待するため）
4. 発行された **チャネルID**（Step 1 の `LINE_CHANNEL_ID`）と **LIFF ID** をメモ。

---

## Step 3. GitHub Secrets に3つの値を登録して自動デプロイ

GitHub リポジトリの **Settings → Secrets and variables → Actions → New repository secret** で以下3つを登録：

| Secret 名 | 設定する値 |
|---|---|
| `VITE_SUPABASE_URL` | `https://<PROJECT_REF>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | Supabase の `anon` public key |
| `VITE_LIFF_ID` | Step 2 で取得した LIFF ID（例: `200xxxxxxx-xxxxxxxx`） |

登録後、GitHub の **Actions → Deploy to GitHub Pages → Run workflow** を実行すると、本番接続された LINE ミニアプリが自動で公開されます。

---

## Step 4. リッチメニュー・定時通知・メール自動取込（任意）

- **LINEから1タップ起動**:
  - LINE公式アカウント（Messaging API）のリッチメニューのアクションに URL `https://miniapp.line.me/<あなたのLIFF_ID>` を設定。
- **パートナーの招待**:
  - 1人目がミニアプリを開いてグループ作成 → 右上「設定」→「LINEでパートナーを招待する」からトーク送信。
  - パートナーはそのURLを開くだけで招待コード自動入力＆1タップで参加完了。
- **カード速報メール自動取込**:
  - `gas/mail-ingestor.gs` を Google Apps Script に貼り付け、Script Properties に `SUPABASE_WEBHOOK_URL` / `GAS_WEBHOOK_SECRET` / `HOUSEHOLD_ID` を設定して時間トリガーを有効化。
- **毎朝8時のLINE定時通知**:
  - Supabase Cron または GitHub Actions のスケジュールから `POST https://<PROJECT_REF>.supabase.co/functions/v1/line-notify`（ヘッダー `x-cron-secret`、ボディ `{"mode":"daily_digest"}`）を毎朝8:00 JST に実行。
