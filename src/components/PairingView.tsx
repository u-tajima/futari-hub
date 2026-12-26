import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useApp } from '../store/AppContext';

export function PairingView() {
  const { currentUser, createHousehold, joinHousehold } = useApp();
  const [mode, setMode] = useState<'select' | 'create' | 'join'>('select');
  const [groupName, setGroupName] = useState(`${currentUser.display_name}たちの家`);
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState('');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    createHousehold(groupName);
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinHousehold(inviteCode)) {
      setError('4文字以上の招待コードを入力してください（例: FTR-2026）');
    }
  };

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
            {currentUser.display_name}さんでログイン中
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
                <p className="mt-0.5 text-[12px] text-[#8E8E93]">招待コードを発行する</p>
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
                className="h-11 flex-1 rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white"
              >
                作成
              </button>
            </div>
          </form>
        )}

        {mode === 'join' && (
          <form onSubmit={handleJoin} className="space-y-3">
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
                className="h-11 flex-1 rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white"
              >
                参加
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
