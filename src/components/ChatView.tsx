import { useEffect, useRef, useState } from 'react';
import { Bell, Bot, Copy, HelpCircle, Send } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { BottomSheet } from './BottomSheet';

const QUICK_COMMANDS = [
  { label: '今日', cmd: '今日' },
  { label: '明日', cmd: '明日' },
  { label: '今週', cmd: '今週' },
  { label: '買い物', cmd: '買い物' },
  { label: 'タスク', cmd: 'タスク' },
  { label: '精算', cmd: '精算' },
  { label: 'ステータス', cmd: 'ステータス' },
  { label: '残高', cmd: '残高' },
  { label: '夕飯 いる', cmd: '夕飯 いる' },
  { label: '夕飯 不要', cmd: '夕飯 不要' },
  { label: 'ヘルプ', cmd: 'ヘルプ' },
];

const WEBHOOK_URL = 'https://xnefpgjlkktztdjnwxiq.supabase.co/functions/v1/line-webhook';

export function ChatView() {
  const { household, currentUser, chatMessages, sendChatMessage, showToast } = useApp();
  const [draft, setDraft] = useState('');
  const [notifyLine, setNotifyLine] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages.length]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    const text = draft;
    setDraft('');
    await sendChatMessage(text, notifyLine);
  };

  const handleCopy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showToast(`${label}をコピーしました`);
    } catch {
      showToast(value);
    }
  };

  const formatTime = (iso: string) => {
    try {
      return new Date(iso).toLocaleTimeString('ja-JP', {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* Top Compact Bar: LINE Group Status + Quick Commands */}
      <div className="shrink-0 border-b border-[#E5E5EA] bg-white/95 px-3 py-2 backdrop-blur-md">
        <div className="mb-2 flex items-center justify-between px-1">
          <div className="flex items-center gap-1.5 text-[12px]">
            <span
              className={`h-2 w-2 rounded-full ${
                household?.line_group_id ? 'bg-[#0F766E]' : 'bg-[#C7C7CC]'
              }`}
            />
            <span className="font-medium text-[#3C3C43]">
              {household?.line_group_id ? 'LINEグループ連携中' : 'アプリ内チャット・通知'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0F766E]"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            LINE連携・使い方
          </button>
        </div>

        <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
          {QUICK_COMMANDS.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => void sendChatMessage(item.cmd, false)}
              className="shrink-0 rounded-full bg-[#F2F2F7] px-3 py-1 text-[12px] font-medium text-[#1C1C1E] transition active:scale-95 active:bg-[#E5E5EA]"
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Chat Message Timeline */}
      <div className="no-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {chatMessages.length === 0 ? (
          <div className="py-12 text-center text-[13px] text-[#8E8E93]">
            上のチップを押すか、「買 牛乳」のように送ってみてください
          </div>
        ) : (
          chatMessages.map((msg) => {
            const isMine = msg.sender_type === 'user' && msg.sender_user_id === currentUser.id;
            const isBot = msg.sender_type === 'bot';
            const isNotif = msg.sender_type === 'notification';

            if (isMine) {
              return (
                <div key={msg.id} className="flex flex-col items-end">
                  <div className="max-w-[82%] rounded-2xl rounded-br-md bg-[#0F766E] px-3.5 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap text-white">
                    {msg.body}
                  </div>
                  <span className="mt-1 px-1 text-[10px] text-[#8E8E93] tabular-nums">
                    {formatTime(msg.created_at)}
                    {msg.source === 'line' ? ' · LINE' : ''}
                  </span>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex flex-col items-start">
                <div className="mb-1 flex items-center gap-1 px-1 text-[11px] font-medium text-[#8E8E93]">
                  {isBot && <Bot className="h-3.5 w-3.5 text-[#0F766E]" />}
                  {isNotif && <Bell className="h-3.5 w-3.5 text-[#D97757]" />}
                  <span>{msg.sender_name}</span>
                  {msg.source === 'line' && <span>· LINE</span>}
                </div>

                <div className="max-w-[86%] rounded-2xl rounded-bl-md bg-white px-3.5 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap text-[#1C1C1E] ring-1 ring-black/4">
                  {msg.action_summary && (
                    <p className="mb-1 text-[11px] font-semibold text-[#0F766E]">
                      {msg.action_summary}
                    </p>
                  )}
                  {msg.body}
                </div>
                <span className="mt-1 px-1 text-[10px] text-[#8E8E93] tabular-nums">
                  {formatTime(msg.created_at)}
                </span>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Bottom Message Composer */}
      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-[#E5E5EA] bg-white px-3 py-2"
      >
        <div className="flex items-center gap-2">
          <input
            id="chat-composer-input"
            name="chatMessage"
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="自由に指示（例: 帰りに牛乳買って / 夕飯不要21時帰り）"
            className="min-w-0 flex-1 rounded-full bg-[#F2F2F7] px-4 py-2 text-[14px] outline-none placeholder:text-[#8E8E93]"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="送信"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F766E] text-white transition active:scale-95 disabled:opacity-35"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>

        <label
          htmlFor="chat-also-line"
          className="mt-1.5 flex items-center justify-end gap-1.5 px-1 text-[11px] text-[#8E8E93]"
        >
          <input
            id="chat-also-line"
            name="alsoNotifyLine"
            type="checkbox"
            checked={notifyLine}
            onChange={(e) => setNotifyLine(e.target.checked)}
            className="h-3.5 w-3.5 accent-[#0F766E]"
          />
          通常メッセージもLINEへ通知する
        </label>
      </form>

      {/* Help & LINE Bot Setup Sheet */}
      <BottomSheet
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        title="チャット操作・LINEトーク連携"
      >
        <div className="space-y-4">
          <section>
            <p className="mb-1.5 px-1 text-[12px] font-semibold text-[#8E8E93]">
              自由文でもそのまま操作できます（AI変換対応）
            </p>
            <div className="overflow-hidden rounded-2xl bg-white text-[13px]">
              {[
                ['帰りに牛乳と卵買ってきて', '買い物リストに一括追加'],
                ['牛乳買った / 卵やっぱ消して', '購入済み・リスト削除'],
                ['金曜までに保険更新を夫担当でタスク追加', '期限・担当つき手続き追加'],
                ['毎週日曜にお風呂掃除をルーティンに追加', '繰り返し家事を追加・完了'],
                ['残業だから夕飯いらない、21時帰り', '夕飯不要＋帰宅時間を更新'],
                ['明日の19時に渋谷でディナー', '予定の追加・時間変更・削除'],
                ['明日のGoogleの予定反映して', '未公開Google予定を共有反映'],
                ['昨日ドラッグストアで3600円立て替えた', '立替記録・直近明細の取消'],
                ['全部精算済みにした / 残高は35万円', '一括精算・共通口座残高記録'],
                ['今日 / 明日 / 今週 / タスク / ステータス / 残高', '各種サマリーを照会'],
              ].map(([cmd, desc], idx) => (
                <div
                  key={cmd}
                  className={`flex items-center justify-between gap-2 px-4 py-2.5 ${
                    idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                  }`}
                >
                  <code className="font-mono text-[11px] font-semibold text-[#0F766E]">{cmd}</code>
                  <span className="shrink-0 text-[12px] text-[#636366]">{desc}</span>
                </div>
              ))}
            </div>
          </section>

          <section>
            <p className="mb-1.5 px-1 text-[12px] font-semibold text-[#8E8E93]">
              LINEトーク画面と双方向連携する手順
            </p>
            <div className="space-y-2.5 rounded-2xl bg-white p-4 text-[13px] leading-relaxed text-[#3C3C43]">
              <p>
                1. LINE Developers で「Messaging API」チャネル（公式アカウント）を作成し、Webhook URL に以下を設定：
              </p>
              <button
                type="button"
                onClick={() => void handleCopy(WEBHOOK_URL, 'Webhook URL')}
                className="flex w-full items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] px-3 py-2 text-left font-mono text-[11px] text-[#1C1C1E]"
              >
                <span className="truncate">{WEBHOOK_URL}</span>
                <Copy className="h-3.5 w-3.5 shrink-0 text-[#0F766E]" />
              </button>
              <p>
                2. 夫婦＋ボットのLINEグループを作って招待し、トークで以下を送ると通知先として連携されます：
              </p>
              <button
                type="button"
                onClick={() =>
                  void handleCopy(`連携 ${household?.invite_code ?? 'FTR-2026'}`, '連携コマンド')
                }
                className="flex w-full items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] px-3 py-2 text-left font-mono text-[12px] font-semibold text-[#0F766E]"
              >
                <span>連携 {household?.invite_code ?? 'FTR-2026'}</span>
                <Copy className="h-3.5 w-3.5 shrink-0" />
              </button>
            </div>
          </section>
        </div>
      </BottomSheet>
    </div>
  );
}
