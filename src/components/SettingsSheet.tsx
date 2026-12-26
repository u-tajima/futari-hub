import { useState } from 'react';
import { Bell, Copy, KeyRound, RotateCcw, Send, Users } from 'lucide-react';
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
      title="グループ・LINE通知設定"
      subtitle={isDemoMode ? 'ローカルデモモードで動作中（Supabase未接続）' : 'Supabase Realtime 接続中'}
    >
      <div className="space-y-4">
        {/* Household & Invite Code */}
        <section className="rounded-2xl border border-stone-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs text-stone-400">グループ</p>
              <p className="text-sm font-bold text-stone-900">{household?.name}</p>
            </div>
            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex items-center gap-1.5 rounded-xl bg-stone-100 px-3 py-1.5 font-mono text-xs font-bold text-stone-700 active:scale-95"
            >
              {household?.invite_code}
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-3 text-xs">
            <span className="text-stone-500">
              ログイン中: <strong className="text-stone-900">{currentUser.display_name}</strong>
              {partner ? ` / パートナー: ${partner.display_name}` : ''}
            </span>
          </div>
        </section>

        {/* Manual LINE Notification */}
        <section className="rounded-2xl border border-stone-200 bg-white p-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-stone-700">
            <Bell className="h-3.5 w-3.5 text-[#1F4D3F]" />
            パートナーへ手動LINE通知
          </div>
          <p className="mb-2.5 text-[11px] text-stone-500">
            無料枠（月200通）に収めるため、定時通知は毎朝8時のみ・必要な時だけ手動通知します。
          </p>
          <form onSubmit={handleSend} className="flex gap-2">
            <input
              type="text"
              value={manualMessage}
              onChange={(e) => setManualMessage(e.target.value)}
              placeholder="帰りに牛乳お願い！"
              className="flex-1 rounded-xl border border-stone-300 px-3 py-2 text-xs outline-none focus:border-[#1F4D3F]"
            />
            <button
              type="submit"
              aria-label="LINE通知を送信"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1F4D3F] text-white"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>

          {notificationLogs.length > 0 && (
            <ul className="mt-3 space-y-1.5 border-t border-stone-100 pt-2.5">
              {notificationLogs.slice(0, 3).map((log) => (
                <li key={log.id} className="text-[11px] text-stone-500">
                  <span className="font-semibold text-stone-700">{log.recipientName}宛</span>:{' '}
                  {log.message}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Demo Controls */}
        <section className="space-y-2 rounded-2xl border border-stone-200 bg-white p-4">
          <p className="text-xs font-bold text-stone-600">プレビュー・検証ツール</p>
          <button
            type="button"
            onClick={() => {
              switchActiveUser();
              onClose();
            }}
            className="flex w-full items-center justify-between rounded-xl bg-stone-50 px-3.5 py-2.5 text-xs font-semibold text-stone-800 hover:bg-stone-100"
          >
            <span className="inline-flex items-center gap-2">
              <Users className="h-4 w-4 text-[#1F4D3F]" />
              {partner?.display_name ?? 'パートナー'}視点に切り替え
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              leaveHouseholdForPreview();
            }}
            className="flex w-full items-center justify-between rounded-xl bg-stone-50 px-3.5 py-2.5 text-xs font-semibold text-stone-800 hover:bg-stone-100"
          >
            <span className="inline-flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-stone-600" />
              初回ペアリング画面を確認
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              resetDemoData();
              onClose();
            }}
            className="flex w-full items-center justify-between rounded-xl bg-stone-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
          >
            <span className="inline-flex items-center gap-2">
              <RotateCcw className="h-4 w-4" />
              デモデータをリセット
            </span>
          </button>
        </section>
      </div>
    </BottomSheet>
  );
}
