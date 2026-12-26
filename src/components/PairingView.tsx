import { useState } from 'react';
import { ArrowRight, KeyRound, Plus, ShieldCheck } from 'lucide-react';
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
      className="flex h-dvh w-full max-w-[480px] mx-auto flex-col justify-between bg-[#F7F5F0] px-6"
      style={{
        paddingTop: 'calc(32px + env(safe-area-inset-top, 0px))',
        paddingBottom: 'calc(24px + env(safe-area-inset-bottom, 0px))',
      }}
    >
      <div>
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1F4D3F] shadow-sm">
            <svg viewBox="0 0 64 64" className="h-8 w-8" aria-hidden="true">
              <circle cx="24" cy="32" r="13" fill="#E8A57B" fillOpacity="0.95" />
              <circle cx="40" cy="32" r="13" fill="#8CC5B0" fillOpacity="0.92" />
              <path d="M32 21.6a13 13 0 0 0 0 20.8 13 13 0 0 0 0-20.8Z" fill="#F7F5F0" />
            </svg>
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wider text-emerald-800 uppercase">
              Futari Hub
            </p>
            <h1 className="text-xl font-bold text-stone-900">ふたりの空間をはじめる</h1>
          </div>
        </div>

        <div className="mb-6 rounded-2xl border border-stone-200/80 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 items-center justify-center rounded-full text-sm font-bold text-white"
              style={{ backgroundColor: currentUser.accent_color }}
            >
              {currentUser.display_name.slice(0, 1)}
            </div>
            <div>
              <p className="text-xs text-stone-500">LINEアカウント連携済み</p>
              <p className="text-sm font-semibold text-stone-900">{currentUser.display_name}</p>
            </div>
            <ShieldCheck className="ml-auto h-5 w-5 text-emerald-700" />
          </div>
        </div>

        {mode === 'select' && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setMode('create')}
              className="flex w-full items-center justify-between rounded-2xl bg-[#1F4D3F] p-5 text-left text-white shadow-sm transition active:scale-[0.99]"
            >
              <div>
                <p className="text-base font-bold">新しいグループを作成</p>
                <p className="mt-1 text-xs text-emerald-100/90">
                  招待コードを発行してパートナーを招待する
                </p>
              </div>
              <Plus className="h-5 w-5 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setMode('join')}
              className="flex w-full items-center justify-between rounded-2xl border border-stone-200 bg-white p-5 text-left text-stone-900 shadow-xs transition active:scale-[0.99]"
            >
              <div>
                <p className="text-base font-bold">招待コードで参加</p>
                <p className="mt-1 text-xs text-stone-500">
                  パートナーから届いたコードを入力する
                </p>
              </div>
              <KeyRound className="h-5 w-5 shrink-0 text-stone-500" />
            </button>
          </div>
        )}

        {mode === 'create' && (
          <form onSubmit={handleCreate} className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5">
            <div>
              <label htmlFor="group-name" className="block text-xs font-semibold text-stone-600">
                グループ名
              </label>
              <input
                id="group-name"
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700 focus:bg-white"
                required
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMode('select')}
                className="flex-1 rounded-xl border border-stone-200 py-2.5 text-sm font-semibold text-stone-600"
              >
                戻る
              </button>
              <button
                type="submit"
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#1F4D3F] py-2.5 text-sm font-semibold text-white"
              >
                作成する
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </form>
        )}

        {mode === 'join' && (
          <form onSubmit={handleJoin} className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5">
            <div>
              <label htmlFor="invite-code" className="block text-xs font-semibold text-stone-600">
                招待コード
              </label>
              <input
                id="invite-code"
                type="text"
                value={inviteCode}
                onChange={(e) => {
                  setInviteCode(e.target.value.toUpperCase());
                  setError('');
                }}
                placeholder="例: FTR-2026"
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 font-mono text-base tracking-widest uppercase outline-none focus:border-emerald-700 focus:bg-white"
                required
              />
              {error && <p className="mt-1.5 text-xs text-rose-600">{error}</p>}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMode('select')}
                className="flex-1 rounded-xl border border-stone-200 py-2.5 text-sm font-semibold text-stone-600"
              >
                戻る
              </button>
              <button
                type="submit"
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#1F4D3F] py-2.5 text-sm font-semibold text-white"
              >
                参加する
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </form>
        )}
      </div>

      <p className="text-center text-xs text-stone-400">
        RLSにより同じグループの2人だけがデータを閲覧・編集できます
      </p>
    </div>
  );
}
