import { useState } from 'react';
import { ChevronRight, Copy, Send } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { BottomSheet } from './BottomSheet';

export function SettingsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const {
    isDemoMode,
    household,
    currentUser,
    partner,
    notificationLogs,
    switchActiveUser,
    leaveHouseholdForPreview,
    resetDemoData,
    sendPartnerNotification,
    showToast,
  } = useApp();

  const [manualMessage, setManualMessage] = useState('');

  const handleCopyCode = async () => {
    if (!household?.invite_code) return;
    try {
      await navigator.clipboard.writeText(household.invite_code);
      showToast('招待コードをコピーしました');
    } catch {
      showToast(`招待コード: ${household.invite_code}`);
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualMessage.trim()) return;
    void sendPartnerNotification(manualMessage);
    setManualMessage('');
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="設定"
      subtitle={isDemoMode ? 'ローカルデモモード' : 'Supabase 接続中'}
    >
      <div className="space-y-5">
        {/* Household info */}
        <section>
          <p className="mb-1.5 px-1 text-[12px] font-semibold text-[#8E8E93]">グループ</p>
          <div className="overflow-hidden rounded-2xl bg-white">
            <div className="flex items-center justify-between px-4 py-3 text-[14px]">
              <span className="text-[#8E8E93]">グループ名</span>
              <span className="font-medium text-[#1C1C1E]">{household?.name}</span>
            </div>
            <button
              type="button"
              onClick={handleCopyCode}
              className="flex w-full items-center justify-between border-t border-[#E5E5EA] px-4 py-3 text-[14px] active:bg-[#F2F2F7]"
            >
              <span className="text-[#8E8E93]">招待コード</span>
              <span className="inline-flex items-center gap-1.5 font-mono font-medium text-[#0F766E]">
                {household?.invite_code}
                <Copy className="h-3.5 w-3.5" />
              </span>
            </button>
            <div className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-3 text-[14px]">
              <span className="text-[#8E8E93]">メンバー</span>
              <span className="text-[#1C1C1E]">
                {currentUser.display_name}
                {partner ? ` / ${partner.display_name}` : ''}
              </span>
            </div>
          </div>
        </section>

        {/* Manual LINE Notify */}
        <section>
          <p className="mb-1.5 px-1 text-[12px] font-semibold text-[#8E8E93]">LINE通知</p>
          <div className="overflow-hidden rounded-2xl bg-white p-3">
            <form onSubmit={handleSend} className="flex gap-2">
              <input
                id="manual-line-msg"
                name="manualLineMessage"
                type="text"
                value={manualMessage}
                onChange={(e) => setManualMessage(e.target.value)}
                placeholder={`${partner?.display_name ?? 'パートナー'}へメッセージを送る...`}
                className="flex-1 rounded-xl bg-[#F2F2F7] px-3 py-2 text-[14px] outline-none"
              />
              <button
                type="submit"
                aria-label="送信"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0F766E] text-white"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>

            {notificationLogs.length > 0 && (
              <ul className="mt-2.5 space-y-1 border-t border-[#E5E5EA] pt-2 text-[12px] text-[#8E8E93]">
                {notificationLogs.slice(0, 3).map((log) => (
                  <li key={log.id} className="truncate">
                    {log.recipientName}宛: {log.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Demo Actions */}
        <section>
          <p className="mb-1.5 px-1 text-[12px] font-semibold text-[#8E8E93]">操作</p>
          <div className="overflow-hidden rounded-2xl bg-white text-[15px]">
            <button
              type="button"
              onClick={() => {
                switchActiveUser();
                onClose();
              }}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-[#1C1C1E] active:bg-[#F2F2F7]"
            >
              <span>{partner?.display_name ?? 'パートナー'}視点に切替</span>
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                leaveHouseholdForPreview();
              }}
              className="flex w-full items-center justify-between border-t border-[#E5E5EA] px-4 py-3 text-left text-[#1C1C1E] active:bg-[#F2F2F7]"
            >
              <span>ペアリング画面を確認</span>
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
            </button>
            <button
              type="button"
              onClick={() => {
                resetDemoData();
                onClose();
              }}
              className="flex w-full items-center justify-between border-t border-[#E5E5EA] px-4 py-3 text-left text-[#D9534F] active:bg-[#F2F2F7]"
            >
              <span>デモデータを初期化</span>
            </button>
          </div>
        </section>
      </div>
    </BottomSheet>
  );
}
