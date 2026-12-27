# Futari Hub（夫婦向け情報共有 LINE ミニアプリ）

夫婦2人専用のクローズドな情報共有 LINE ミニアプリです。
詳細仕様は [SPEC.md](./SPEC.md)、本番 LINE ミニアプリ化の手順は [SETUP_LINE_MINIAPP.md](./SETUP_LINE_MINIAPP.md) を参照してください。

## 主な機能

- **今日（ホーム）**: 夕飯いる/不要・帰宅予定のワンタップ共有、今日の予定、買い物・期限間近、夫/妻/家の未精算サマリー
- **カレンダー**: 週表示デフォルト（見出し直接表示）、月表示切替、繰り返し、期限タスクオーバーレイ、**Googleカレンダー連携（`.ics` / iCal URL 同期・反映ボタンを押すまで「Googleの予定」として詳細非表示）**
- **家計**: テンキー入力＋**立替元/立替先（夫・妻・家）** 3択選択＆自動相殺精算、共通口座リンク＆残高メモ、GAS速報メール仮計上、**CSV突合（Shift-JIS/UTF-8自動判定・±3日一致更新・メモ/カテゴリ保持・重複スキップ）**
- **タスク**: タブ切り替えなしの1画面統合リスト（買い物＋購入履歴復活、手続き＋サブタスク/URL、ルーティン家事）
- **LINEミニアプリ完全対応**:
  - `liff.getIDToken()` → `line-auth` Edge Function → Supabase Auth (RLS) 自動ログイン
  - 外部リンクを `liff.openWindow({ external: true })` で安全に外部ブラウザ起動
  - `liff.shareTargetPicker()` ＋ `?invite=CODE` ディープリンクでパートナーを1タップ招待
  - 全テーブル Supabase Realtime リアルタイム同期

## 開発・プレビュー

```bash
npm install
npm run dev
```

`.env`（または GitHub Secrets）未設定時はプレビューモードで動作し、設定すると自動的に LINE ミニアプリ＋Supabase 本番同期モードに切り替わります。
