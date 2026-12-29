import { useEffect, useState } from 'react';
import {
  Check,
  ChevronRight,
  CircleHelp,
  Copy,
  KeyRound,
  Plus,
  Send,
  Share2,
  Trash2,
} from 'lucide-react';
import { shareInviteViaLine } from '../lib/liff';
import {
  createMcpToken,
  fetchMcpTokens,
  getMcpEndpointUrl,
  revokeMcpToken,
  type McpTokenSummary,
} from '../lib/supabaseRepo';
import { useApp } from '../store/AppContext';
import { BottomSheet } from './BottomSheet';
import { HelpDialog, type HelpTopic } from './HelpDialog';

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
  const [mcpTokens, setMcpTokens] = useState<McpTokenSummary[]>([]);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [issuingToken, setIssuingToken] = useState(false);
  const [newRawToken, setNewRawToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'url' | 'token' | null>(null);
  const [helpTopic, setHelpTopic] = useState<HelpTopic | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  const openHelp = (topic: HelpTopic | null = null) => {
    setHelpTopic(topic);
    setHelpOpen(true);
  };

  const mcpUrl = getMcpEndpointUrl();

  useEffect(() => {
    if (!open || isDemoMode || !currentUser?.id) return;
    let cancelled = false;
    setMcpLoading(true);
    void fetchMcpTokens(currentUser.id).then((list) => {
      if (!cancelled) {
        setMcpTokens(list);
        setMcpLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, isDemoMode, currentUser?.id]);

  const handleCopyText = async (value: string, key: 'url' | 'token', msg: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
      showToast(msg);
    } catch {
      showToast(msg);
    }
  };

  const handleIssueMcpToken = async () => {
    if (!household?.id || !currentUser?.id || issuingToken) return;
    setIssuingToken(true);
    try {
      const { record, rawToken } = await createMcpToken(
        household.id,
        currentUser.id,
        `Gemini (${new Date().toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })})`,
      );
      setMcpTokens((prev) => [record, ...prev]);
      setNewRawToken(rawToken);
      showToast('MCP 接続トークンを発行しました');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'トークン発行に失敗しました');
    } finally {
      setIssuingToken(false);
    }
  };

  const handleRevokeMcpToken = async (id: string) => {
    try {
      await revokeMcpToken(id);
      setMcpTokens((prev) => prev.filter((t) => t.id !== id));
      showToast('トークンを失効しました');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'トークン削除に失敗しました');
    }
  };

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
    <>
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
      headerAction={
        <button
          type="button"
          onClick={() => openHelp(null)}
          aria-label="連携手順・ヘルプを開く"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#8E8E93] transition hover:text-[#3C3C43] active:scale-95 active:bg-black/6"
        >
          <CircleHelp className="h-[17px] w-[17px]" />
        </button>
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

        {/* Gemini App (MCP) Integration */}
        <section>
          <div className="mb-1.5 flex items-center justify-between px-1">
            <p className="text-[12px] font-semibold text-[#8E8E93]">
              Gemini アプリ（MCP）連携
            </p>
            <button
              type="button"
              onClick={() => openHelp('mcp')}
              aria-label="Gemini連携手順を表示"
              className="flex h-6 w-6 items-center justify-center rounded-full text-[#AEAEB2] transition active:bg-black/6 active:text-[#3C3C43]"
            >
              <CircleHelp className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="overflow-hidden rounded-2xl bg-white">
            <button
              type="button"
              onClick={() => handleCopyText(mcpUrl, 'url', 'MCP サーバーURLをコピーしました')}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left active:bg-[#F2F2F7]"
            >
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-[#8E8E93]">MCP サーバーURL</p>
                <p className="truncate font-mono text-[12px] text-[#1C1C1E]">{mcpUrl}</p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#F2F2F7] px-2.5 py-1.5 text-[12px] font-medium text-[#0F766E]">
                {copiedKey === 'url' ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                コピー
              </span>
            </button>

            {!isDemoMode ? (
              <div className="border-t border-[#E5E5EA] px-4 py-3">
                <button
                  type="button"
                  disabled={issuingToken}
                  onClick={handleIssueMcpToken}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#0F766E] py-2.5 text-[14px] font-semibold text-white active:opacity-85 disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  {issuingToken ? '発行中...' : '接続トークンを発行'}
                </button>

                {newRawToken && (
                  <div className="mt-3 rounded-xl border border-[#0F766E]/25 bg-[#F0FDFA] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#0F766E]">
                        <KeyRound className="h-3.5 w-3.5" />
                        発行済みトークン（1回限り表示）
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(newRawToken, 'token', '接続トークンをコピーしました')
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[12px] font-semibold text-[#0F766E] shadow-2xs"
                      >
                        {copiedKey === 'token' ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        コピー
                      </button>
                    </div>
                    <p className="mt-1.5 break-all rounded-lg bg-white px-2.5 py-2 font-mono text-[12px] text-[#1C1C1E]">
                      {newRawToken}
                    </p>
                  </div>
                )}

                {mcpLoading ? (
                  <p className="mt-3 text-[12px] text-[#8E8E93]">トークン一覧を読み込み中...</p>
                ) : mcpTokens.length > 0 ? (
                  <ul className="mt-3 divide-y divide-[#E5E5EA] border-t border-[#E5E5EA]">
                    {mcpTokens.map((tk) => (
                      <li
                        key={tk.id}
                        className="flex items-center justify-between gap-2 py-2.5 text-[13px]"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-[#1C1C1E]">{tk.label}</p>
                          <p className="font-mono text-[11px] text-[#8E8E93]">
                            {tk.token_prefix} ・{' '}
                            {tk.last_used_at
                              ? `最終利用 ${new Date(tk.last_used_at).toLocaleDateString('ja-JP')}`
                              : '未使用'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRevokeMcpToken(tk.id)}
                          aria-label={`${tk.label}を失効`}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#8E8E93] active:bg-[#FEE2E2] active:text-[#D9534F]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : (
              <p className="border-t border-[#E5E5EA] px-4 py-3 text-[12px] text-[#8E8E93]">
                接続トークンの発行は LINE ログイン後の本番環境で利用できます。
              </p>
            )}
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
    <HelpDialog
      open={helpOpen}
      initialTopic={helpTopic}
      onClose={() => setHelpOpen(false)}
      onCopied={showToast}
    />
    </>
  );
}
