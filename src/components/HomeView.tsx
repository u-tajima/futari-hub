import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Bell,
  CalendarDays,
  Check,
  Clock,
  ShoppingBag,
  Utensils,
  Wallet,
} from 'lucide-react';
import {
  addDays,
  doesEventOccurOnDate,
  formatCurrency,
  formatJapaneseDate,
  formatTimeRange,
  getTodayKey,
} from '../lib/date';
import { calculateSettlement } from '../lib/settlement';
import { useApp } from '../store/AppContext';
import type { TabId } from '../types/models';
import { BottomSheet } from './BottomSheet';

const RETURN_PRESETS = ['18:00頃', '19:00頃', '20:00頃', '21:30以降', '直帰・在宅'];

export function HomeView({ onNavigate }: { onNavigate: (tab: TabId) => void }) {
  const {
    currentUser,
    partner,
    events,
    dailyStatuses,
    transactions,
    tasks,
    updateDailyStatus,
    toggleTaskComplete,
    sendPartnerNotification,
  } = useApp();

  const [returnSheetOpen, setReturnSheetOpen] = useState(false);
  const [customReturn, setCustomReturn] = useState('');

  const today = getTodayKey();
  const soonLimit = addDays(today, 3);

  const myStatus = dailyStatuses.find(
    (s) => s.user_id === currentUser.id && s.target_date === today,
  );
  const partnerStatus = partner
    ? dailyStatuses.find((s) => s.user_id === partner.id && s.target_date === today)
    : null;

  const todayEvents = useMemo(
    () =>
      events
        .filter((ev) => doesEventOccurOnDate(ev, today))
        .sort((a, b) => a.start_at.localeCompare(b.start_at)),
    [events, today],
  );

  const shoppingPending = useMemo(
    () => tasks.filter((t) => t.list_type === 'shopping' && !t.is_completed),
    [tasks],
  );

  const upcomingTasks = useMemo(
    () =>
      tasks
        .filter(
          (t) =>
            t.list_type !== 'shopping' &&
            !t.is_completed &&
            t.due_date !== null &&
            t.due_date <= soonLimit,
        )
        .sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? '')),
    [tasks, soonLimit],
  );

  const settlement = useMemo(
    () => calculateSettlement(transactions, currentUser, partner),
    [transactions, currentUser, partner],
  );

  const provisionalCount = useMemo(
    () => transactions.filter((t) => t.status === 'provisional').length,
    [transactions],
  );

  const handleToggleDinner = () => {
    const next = myStatus?.dinner_needed === true ? false : true;
    updateDailyStatus({ dinner_needed: next });
  };

  const handleQuickNotifyStatus = () => {
    const dinnerText =
      myStatus?.dinner_needed === true
        ? '夕飯いる'
        : myStatus?.dinner_needed === false
          ? '夕飯不要'
          : '夕飯未定';
    const timeText = myStatus?.return_time ? ` / 帰宅 ${myStatus.return_time}` : '';
    void sendPartnerNotification(`今日のステータスを更新しました（${dinnerText}${timeText}）`);
  };

  const ownerBadgeColor = (owner: 'me' | 'partner' | 'both') => {
    if (owner === 'me') return 'bg-[#2E6F5E]';
    if (owner === 'partner') return 'bg-[#C96A42]';
    return 'bg-[#3D527A]';
  };

  return (
    <div className="space-y-4 px-4 pt-3 pb-6">
      {/* Date Headline */}
      <div className="flex items-end justify-between px-0.5">
        <div>
          <p className="text-[11px] font-semibold tracking-wider text-stone-400 uppercase">TODAY</p>
          <h2 className="text-xl font-bold tracking-tight text-stone-900">
            {formatJapaneseDate(today)}
          </h2>
        </div>
        <button
          type="button"
          onClick={handleQuickNotifyStatus}
          className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 shadow-2xs transition active:scale-95 hover:border-emerald-700/40"
        >
          <Bell className="h-3.5 w-3.5 text-[#1F4D3F]" />
          LINE通知
        </button>
      </div>

      {/* Quick Status Card */}
      <section className="rounded-3xl border border-stone-200/80 bg-white p-4 shadow-2xs">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-xs font-bold tracking-wide text-stone-500">今日のステータス</span>
          <span className="text-[11px] text-stone-400">タップで切替</span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {/* My Status (Interactive) */}
          <div className="rounded-2xl bg-[#F4F8F6] p-3 ring-1 ring-emerald-900/10">
            <div className="mb-2 flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: currentUser.accent_color }}
              />
              <span className="text-xs font-bold text-stone-800">{currentUser.display_name}</span>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={handleToggleDinner}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold transition active:scale-[0.98] ${
                  myStatus?.dinner_needed === true
                    ? 'bg-[#1F4D3F] text-white'
                    : myStatus?.dinner_needed === false
                      ? 'bg-stone-200 text-stone-700'
                      : 'bg-white text-stone-600 ring-1 ring-stone-200'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Utensils className="h-3.5 w-3.5" />
                  夕飯
                </span>
                <span>
                  {myStatus?.dinner_needed === true
                    ? 'いる'
                    : myStatus?.dinner_needed === false
                      ? '不要'
                      : '未定'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setCustomReturn(myStatus?.return_time ?? '');
                  setReturnSheetOpen(true);
                }}
                className="flex w-full items-center justify-between rounded-xl bg-white px-2.5 py-2 text-xs font-semibold text-stone-700 ring-1 ring-stone-200/90 transition active:scale-[0.98]"
              >
                <span className="inline-flex items-center gap-1.5 text-stone-500">
                  <Clock className="h-3.5 w-3.5" />
                  帰宅
                </span>
                <span className="truncate max-w-[78px] text-stone-900">
                  {myStatus?.return_time || '未設定'}
                </span>
              </button>
            </div>
          </div>

          {/* Partner Status (Read-only display) */}
          <div className="rounded-2xl bg-[#FDF7F4] p-3 ring-1 ring-[#C96A42]/15">
            <div className="mb-2 flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: partner?.accent_color ?? '#C96A42' }}
              />
              <span className="text-xs font-bold text-stone-800">
                {partner?.display_name ?? 'パートナー'}
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between rounded-xl bg-white/90 px-2.5 py-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-stone-500">
                  <Utensils className="h-3.5 w-3.5" />
                  夕飯
                </span>
                <span
                  className={`font-bold ${
                    partnerStatus?.dinner_needed === true
                      ? 'text-[#C96A42]'
                      : partnerStatus?.dinner_needed === false
                        ? 'text-stone-500'
                        : 'text-stone-400'
                  }`}
                >
                  {partnerStatus?.dinner_needed === true
                    ? 'いる'
                    : partnerStatus?.dinner_needed === false
                      ? '不要'
                      : '未設定'}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-xl bg-white/90 px-2.5 py-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-stone-500">
                  <Clock className="h-3.5 w-3.5" />
                  帰宅
                </span>
                <span className="truncate max-w-[78px] font-bold text-stone-800">
                  {partnerStatus?.return_time || '未設定'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Settlement Compact Summary */}
      <button
        type="button"
        onClick={() => onNavigate('finance')}
        className="flex w-full items-center justify-between rounded-3xl bg-[#1F4D3F] p-4 text-left text-white shadow-sm transition active:scale-[0.99]"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-100/85">
            <Wallet className="h-3.5 w-3.5" />
            <span>立替精算サマリー</span>
            {provisionalCount > 0 && (
              <span className="ml-1 rounded-full bg-amber-300/20 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                仮計上 {provisionalCount}件
              </span>
            )}
          </div>
          {settlement.amount > 0 && settlement.fromUser && settlement.toUser ? (
            <p className="mt-1.5 text-base font-bold tracking-tight">
              {settlement.fromUser.display_name} → {settlement.toUser.display_name}{' '}
              <span className="text-lg tabular-nums">{formatCurrency(settlement.amount)}</span>
            </p>
          ) : (
            <p className="mt-1.5 text-base font-bold">精算差額なし</p>
          )}
        </div>
        <ArrowRight className="h-5 w-5 shrink-0 text-emerald-200" />
      </button>

      {/* Today's Schedule */}
      <section className="rounded-3xl border border-stone-200/80 bg-white p-4 shadow-2xs">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <CalendarDays className="h-4 w-4 text-[#1F4D3F]" />
            <h3 className="text-sm font-bold text-stone-900">今日の予定</h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('calendar')}
            className="text-xs font-semibold text-emerald-800 hover:underline"
          >
            すべて見る
          </button>
        </div>

        {todayEvents.length === 0 ? (
          <p className="rounded-2xl bg-stone-50 py-5 text-center text-xs text-stone-400">
            今日の予定はありません
          </p>
        ) : (
          <ul className="space-y-2">
            {todayEvents.map((ev) => (
              <li
                key={ev.id}
                onClick={() => onNavigate('calendar')}
                className="flex cursor-pointer items-center gap-3 rounded-2xl bg-stone-50/90 px-3 py-2.5 transition hover:bg-stone-100"
              >
                <span className={`h-8 w-1 shrink-0 rounded-full ${ownerBadgeColor(ev.owner_type)}`} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-stone-900">{ev.title}</p>
                  <p className="text-[11px] text-stone-500">
                    {formatTimeRange(ev.start_at, ev.end_at, ev.is_all_day)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Shopping & Upcoming Tasks */}
      <section className="rounded-3xl border border-stone-200/80 bg-white p-4 shadow-2xs">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <ShoppingBag className="h-4 w-4 text-[#1F4D3F]" />
            <h3 className="text-sm font-bold text-stone-900">買い物・期限間近</h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('tasks')}
            className="text-xs font-semibold text-emerald-800 hover:underline"
          >
            タスクへ
          </button>
        </div>

        <div className="space-y-2">
          {shoppingPending.slice(0, 4).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => toggleTaskComplete(item.id)}
              className="flex w-full items-center gap-3 rounded-2xl border border-stone-100 bg-stone-50/70 px-3 py-2.5 text-left transition active:scale-[0.99]"
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-stone-300 bg-white text-transparent">
                <Check className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-stone-800">
                {item.title}
              </span>
              <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                買い物
              </span>
            </button>
          ))}

          {upcomingTasks.slice(0, 3).map((task) => (
            <button
              key={task.id}
              type="button"
              onClick={() => onNavigate('tasks')}
              className="flex w-full items-center justify-between gap-2 rounded-2xl border border-amber-200/60 bg-amber-50/50 px-3 py-2.5 text-left"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-stone-800">
                {task.title}
              </span>
              <span className="shrink-0 text-[11px] font-semibold text-amber-800">
                {task.due_date ? formatJapaneseDate(task.due_date) : ''}
              </span>
            </button>
          ))}

          {shoppingPending.length === 0 && upcomingTasks.length === 0 && (
            <p className="rounded-2xl bg-stone-50 py-5 text-center text-xs text-stone-400">
              未完了の買い物や期限間近のタスクはありません
            </p>
          )}
        </div>
      </section>

      {/* Return Time Picker Sheet */}
      <BottomSheet
        open={returnSheetOpen}
        onClose={() => setReturnSheetOpen(false)}
        title="帰宅予定を更新"
        subtitle="ワンタップまたは自由入力で共有できます"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {RETURN_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  updateDailyStatus({ return_time: preset });
                  setReturnSheetOpen(false);
                }}
                className={`rounded-xl border px-3 py-2.5 text-xs font-semibold transition active:scale-95 ${
                  myStatus?.return_time === preset
                    ? 'border-[#1F4D3F] bg-[#1F4D3F] text-white'
                    : 'border-stone-200 bg-white text-stone-700'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateDailyStatus({ return_time: customReturn.trim() || null });
              setReturnSheetOpen(false);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={customReturn}
              onChange={(e) => setCustomReturn(e.target.value)}
              placeholder="例: 20:30 駅着"
              className="flex-1 rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
            />
            <button
              type="submit"
              className="rounded-xl bg-[#1F4D3F] px-4 py-2.5 text-sm font-semibold text-white"
            >
              保存
            </button>
          </form>
        </div>
      </BottomSheet>
    </div>
  );
}
