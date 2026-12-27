import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useApp } from '../store/AppContext';

export function PairingView() {
  const { currentUser, pendingInviteCode, createHousehold, joinHousehold } = useApp();
  const [mode, setMode] = useState<'select' | 'create' | 'join'>(
    pendingInviteCode ? 'join' : 'select',
  );
  const [partyRole, setPartyRole] = useState<'husband' | 'wife'>(
    pendingInviteCode ? 'wife' : currentUser.party_role,
  );
  const [groupName, setGroupName] = useState('ふたりの家');
  const [inviteCode, setInviteCode] = useState(pendingInviteCode ?? '');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    await createHousehold(groupName, partyRole);
    setSubmitting(false);
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    const ok = await joinHousehold(inviteCode, partyRole);
    setSubmitting(false);
    if (!ok) {
      setError('有効な招待コードを入力してください（例: FTR-2026）');
    }
  };

  const roleSelector = (
    <div className="rounded-2xl bg-white p-3.5">
      <p className="mb-1.5 text-[12px] font-medium text-[#8E8E93]">あなたの役割</p>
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
            onClick={() => setPartyRole(r.id)}
            className={`rounded-[9px] py-1.5 transition ${
              partyRole === r.id
                ? 'bg-white font-semibold text-[#1C1C1E] shadow-2xs'
                : 'text-[#8E8E93]'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div
      className="mx-auto flex h-dvh w-full max-w-[480px] flex-col justify-between bg-[#F2F2F7] px-5"
      style={{
        paddingTop: 'calc(40px + env(safe-area-inset-top, 0px))',
        paddingBottom: 'calc(24px + env(safe-area-inset-bottom, 0px))',
      }}
    >
      <div className="space-y-6">
        <div>
          <p className="text-[13px] font-medium text-[#0F766E]">Futari Hub</p>
          <h1 className="mt-1 text-[26px] font-bold tracking-tight text-[#1C1C1E]">
            ふたりのグループ設定
          </h1>
          <p className="mt-1.5 text-[14px] text-[#8E8E93]">
            {currentUser.display_name}さんでLINEログイン済み
          </p>
        </div>

        {mode === 'select' && (
          <div className="overflow-hidden rounded-2xl bg-white">
            <button
              type="button"
              onClick={() => setMode('create')}
              className="flex w-full items-center justify-between px-4 py-4 text-left active:bg-[#F2F2F7]"
            >
              <div>
                <p className="text-[15px] font-semibold text-[#1C1C1E]">新しいグループを作成</p>
                <p className="mt-0.5 text-[12px] text-[#8E8E93]">招待コードを発行してLINEで共有</p>
              </div>
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
            </button>
            <button
              type="button"
              onClick={() => setMode('join')}
              className="flex w-full items-center justify-between border-t border-[#E5E5EA] px-4 py-4 text-left active:bg-[#F2F2F7]"
            >
              <div>
                <p className="text-[15px] font-semibold text-[#1C1C1E]">招待コードで参加</p>
                <p className="mt-0.5 text-[12px] text-[#8E8E93]">パートナーのグループに入る</p>
              </div>
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
            </button>
          </div>
        )}

        {mode === 'create' && (
          <form onSubmit={handleCreate} className="space-y-3">
            {roleSelector}
            <div className="overflow-hidden rounded-2xl bg-white">
              <input
                id="group-name"
                name="groupName"
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="グループ名"
                className="w-full px-4 py-3.5 text-[15px] outline-none"
                required
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMode('select')}
                className="h-11 flex-1 rounded-xl bg-white text-[15px] font-medium text-[#3C3C43]"
              >
                戻る
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="h-11 flex-1 rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white disabled:opacity-50"
              >
                {submitting ? '作成中...' : '作成'}
              </button>
            </div>
          </form>
        )}

        {mode === 'join' && (
          <form onSubmit={handleJoin} className="space-y-3">
            {roleSelector}
            <div className="overflow-hidden rounded-2xl bg-white">
              <input
                id="invite-code"
                name="inviteCode"
                type="text"
                value={inviteCode}
                onChange={(e) => {
                  setInviteCode(e.target.value.toUpperCase());
                  setError('');
                }}
                placeholder="招待コード（例: FTR-2026）"
                className="w-full px-4 py-3.5 font-mono text-[15px] tracking-wider uppercase outline-none"
                required
              />
            </div>
            {error && <p className="px-1 text-[12px] text-[#D9534F]">{error}</p>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMode('select')}
                className="h-11 flex-1 rounded-xl bg-white text-[15px] font-medium text-[#3C3C43]"
              >
                戻る
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="h-11 flex-1 rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white disabled:opacity-50"
              >
                {submitting ? '参加中...' : '参加'}
              </button>
            </div>
          </form>
        )}
      </div>

      <p className="text-center text-[12px] text-[#8E8E93]">
        同じグループの2人だけが閲覧・編集できます
      </p>
    </div>
  );
}
