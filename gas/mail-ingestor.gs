/**
 * Futari Hub - Gmail カード/銀行速報メール自動取込スクリプト (Google Apps Script)
 *
 * セットアップ手順:
 * 1. Gmailでカード・銀行の速報通知メールにラベル「家計簿自動取込」を自動付与するフィルタを作成
 * 2. Script Properties に以下を設定:
 *    - SUPABASE_WEBHOOK_URL : https://<project>.supabase.co/functions/v1/ingest-email-transaction
 *    - GAS_WEBHOOK_SECRET   : Supabase Secrets と同じシークレット文字列
 *    - HOUSEHOLD_ID         : Futari Hub の household_id (UUID)
 * 3. 時間主導トリガーで `pollCardNotificationEmails` を15分〜1時間おきに実行
 */

const TARGET_LABEL = '家計簿自動取込';

function pollCardNotificationEmails() {
  const props = PropertiesService.getScriptProperties();
  const webhookUrl = props.getProperty('SUPABASE_WEBHOOK_URL');
  const webhookSecret = props.getProperty('GAS_WEBHOOK_SECRET');
  const householdId = props.getProperty('HOUSEHOLD_ID');

  if (!webhookUrl || !householdId) {
    throw new Error('Script Properties (SUPABASE_WEBHOOK_URL, HOUSEHOLD_ID) を設定してください');
  }

  const query = `label:${TARGET_LABEL} is:unread`;
  const threads = GmailApp.search(query, 0, 30);

  threads.forEach((thread) => {
    const messages = thread.getMessages();
    messages.forEach((msg) => {
      if (!msg.isUnread()) return;

      const parsed = parseNotificationMail_(msg);
      if (!parsed) return;

      const payload = {
        household_id: householdId,
        date: parsed.date,
        amount: parsed.amount,
        merchant_name: parsed.merchantName,
        category: '未分類',
        memo: parsed.memo,
        payer_type: 'shared_account',
        mail_message_id: msg.getId(),
      };

      const res = UrlFetchApp.fetch(webhookUrl, {
        method: 'post',
        contentType: 'application/json',
        headers: webhookSecret ? { 'x-webhook-secret': webhookSecret } : {},
        payload: JSON.stringify(payload),
        muteHttpExceptions: true,
      });

      if (res.getResponseCode() >= 200 && res.getResponseCode() < 300) {
        msg.markRead();
      } else {
        Logger.log(`Webhook failed (${res.getResponseCode()}): ${res.getContentText()}`);
      }
    });
  });
}

function parseNotificationMail_(msg) {
  const subject = msg.getSubject() || '';
  const body = msg.getPlainBody() || '';
  const receivedDate = Utilities.formatDate(msg.getDate(), 'Asia/Tokyo', 'yyyy-MM-dd');

  // 金額抽出（例: 3,480円 / ¥3,480 / JPY 3,480）
  const amountMatch =
    body.match(/(?:ご利用金額|利用金額|出金金額|金額)[：:\s]*[¥￥]?([0-9,]+)\s*円?/) ||
    body.match(/([0-9,]+)\s*円/) ||
    subject.match(/([0-9,]+)\s*円/);

  if (!amountMatch) return null;
  const amount = Number(amountMatch[1].replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount <= 0) return null;

  // 日付抽出（なければ受信日）
  const dateMatch = body.match(/(20\d{2})[\/年-](\d{1,2})[\/月-](\d{1,2})/);
  const date = dateMatch
    ? `${dateMatch[1]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[3].padStart(2, '0')}`
    : receivedDate;

  // 店名抽出（速報メールは「Visa加盟店」等や空のことも多い）
  const merchantMatch = body.match(/(?:ご利用先|利用店舗|加盟店|お取引先)[：:\s]*([^\r\n]+)/);
  const merchantName = merchantMatch ? merchantMatch[1].trim().slice(0, 60) : 'Visa加盟店';

  return {
    date,
    amount,
    merchantName,
    memo: `速報メール自動取込 (${subject.slice(0, 32)})`,
  };
}
