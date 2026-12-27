import { useState } from 'react';
import { ChevronRight, Copy, Send, Share2 } from 'lucide-react';
import { shareInviteViaLine } from '../lib/liff';
import { useApp } from '../store/AppContext';
import { BottomSheet } from './BottomSheet';

export function SettingsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const {
    isDemoMode,
    inLineClient,
    household,
    currentUser,
    partner,
    notificationLogs,
    updateMyPartyRole,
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

  const handleShareInvite = async () => {
    if (!household) return;
    const outcome = await shareInviteViaLine(household.invite_code, household.name);
    showToast(
      outcome === 'shared'
        ? 'LINEで招待メッセージを送信しました'
        : '招待リンクをクリップボードにコピーしました',
    );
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
      subtitle={
        isDemoMode
          ? 'プレビューモード（未接続）'
          : inLineClient
            ? 'LINEミニアプリ接続中'
            : 'Supabase リアルタイム同期中'
      }
    >
      <div className="space-y-5">
        {/* Household info & LINE Share */}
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
            <button
              type="button"
              onClick={handleShareInvite}
              className="flex w-full items-center justify-between border-t border-[#E5E5EA] px-4 py-3 text-[14px] font-medium text-[#0F766E] active:bg-[#F2F2F7]"
            >
              <span className="inline-flex items-center gap-2">
                <Share2 className="h-4 w-4" />
                LINEでパートナーを招待する
              </span>
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
            </button>
            <div className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-3 text-[14px]">
              <span className="text-[#8E8E93]">メンバー</span>
              <span className="text-[#1C1C1E]">
                {currentUser.display_name}
                {partner ? ` / ${partner.display_name}` : '（招待待ち）'}
              </span>
            </div>
          </div>
        </section>

        {/* My Party Role */}
        <section>
          <p className="mb-1.5 px-1 text-[12px] font-semibold text-[#8E8E93]">立替での役割</p>
          <div className="rounded-2xl bg-white p-3">
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#F2F2F7] p-0.5 text-[14px]">
              {(
                [
                  { id: 'husband', label: '夫' },
                  { id: 'wife', label: '妻' },
                ] as const
              ).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => updateMyPartyRole(r.id)}
                  className={`rounded-[9px] py-1.5 transition ${
                    currentUser.party_role === r.id
                      ? 'bg-white font-semibold text-[#1C1C1E] shadow-2xs'
                      : 'text-[#8E8E93]'
                  }`}
                >
                  {r.label}
                </button>
              ))}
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

        {/* Preview-only Tools (hidden in production mode) */}
        {isDemoMode && (
          <section>
            <p className="mb-1.5 px-1 text-[12px] font-semibold text-[#8E8E93]">プレビュー操作</p>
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
        )}
      </div>
    </BottomSheet>
  );
}
