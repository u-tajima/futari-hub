import { useMemo, useState } from 'react';
import { Bell, Calendar, Check, ChevronRight, Wallet } from 'lucide-react';
import {
  addDays,
  doesEventOccurOnDate,
  formatCurrency,
  formatJapaneseDate,
  formatTimeRange,
  getTodayKey,
} from '../lib/date';
import { useApp } from '../store/AppContext';
import type { TabId } from '../types/models';
import { BottomSheet } from './BottomSheet';

const CATEGORY_COLORS = ['#0F766E', '#3B6EA5', '#D97757', '#8B6F5C', '#9CA3AF'];
const SLIDER_MIN = 17 * 60; // 17:00
const SLIDER_MAX = 24 * 60; // 24:00
const SLIDER_TICKS = ['17:00', '19:00', '21:00', '23:00', '24:00'];

function formatSliderMinutes(totalMinutes: number): string {
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}頃`;
}

function parseMinutesFromReturnTime(value?: string | null): number {
  if (!value) return 19 * 60;
  const m = value.match(/(\d{1,2}):(\d{2})/);
  if (!m) return 19 * 60;
  const total = Number(m[1]) * 60 + Number(m[2]);
  if (!Number.isFinite(total)) return 19 * 60;
  const clamped = Math.max(SLIDER_MIN, Math.min(SLIDER_MAX, total));
  return Math.round(clamped / 15) * 15;
}

export function HomeView({ onNavigate }: { onNavigate: (tab: TabId) => void }) {
  const {
    household,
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

  const today = getTodayKey();
  const soonLimit = addDays(today, 3);
  const currentMonthPrefix = today.slice(0, 7);
  const currentMonthNum = Number(today.slice(5, 7));

  const [returnSheetOpen, setReturnSheetOpen] = useState(false);
  const [sliderMinutes, setSliderMinutes] = useState(19 * 60);
  const [customReturn, setCustomReturn] = useState('');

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

  // 今月の出費サマリー（立替精算は家計タブ専用）
  const monthlyExpense = useMemo(() => {
    const monthTxs = transactions.filter((t) => t.date.startsWith(currentMonthPrefix));
    const houseTxs = monthTxs.filter((t) => t.bearer_party === 'house');
    const targetTxs = houseTxs.length > 0 ? houseTxs : monthTxs;
    const total = targetTxs.reduce((sum, t) => sum + t.amount, 0);

    const catMap = new Map<string, number>();
    for (const tx of targetTxs) {
      const cat = tx.category || '未分類';
      catMap.set(cat, (catMap.get(cat) ?? 0) + tx.amount);
    }
    const categories = [...catMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, amount], idx) => ({
        name,
        amount,
        ratio: total > 0 ? Math.round((amount / total) * 100) : 0,
        color: CATEGORY_COLORS[idx % CATEGORY_COLORS.length],
      }));

    return {
      total,
      count: targetTxs.length,
      provisionalCount: monthTxs.filter((t) => t.status === 'provisional').length,
      categories,
    };
  }, [transactions, currentMonthPrefix]);

  const latestBalance = household?.shared_balance_snapshots[0] ?? null;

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

  const openReturnSheet = () => {
    setSliderMinutes(parseMinutesFromReturnTime(myStatus?.return_time));
    setCustomReturn(myStatus?.return_time ?? '');
    setReturnSheetOpen(true);
  };

  const handleQuickNotifyStatus = () => {
    const dinnerText =
      myStatus?.dinner_needed === true
        ? '夕飯いる'
        : myStatus?.dinner_needed === false
          ? '夕飯不要'
          : '夕飯未定';
    const timeText = myStatus?.return_time ? ` / 帰宅 ${myStatus.return_time}` : ' / 帰宅未定';
    void sendPartnerNotification(`今日のステータスを更新しました（${dinnerText}${timeText}）`);
  };

  const ownerLineColor = (owner: 'me' | 'partner' | 'both') => {
    if (owner === 'me') return 'bg-[#0F766E]';
    if (owner === 'partner') return 'bg-[#D97757]';
    return 'bg-[#3B6EA5]';
  };

  const formatShortDate = (dateKey: string) => {
    const [, m, d] = dateKey.split('-').map(Number);
    return `${m}/${d}`;
  };

  const dinnerState: 'yes' | 'no' | 'unset' =
    myStatus?.dinner_needed === true
      ? 'yes'
      : myStatus?.dinner_needed === false
        ? 'no'
        : 'unset';

  return (
    <div className="space-y-4 px-4 pt-1 pb-8">
      {/* Top Sub-bar */}
      <div className="flex items-center justify-between px-0.5">
        <p className="text-[13px] font-medium text-[#8E8E93]">{formatJapaneseDate(today)}</p>
        <button
          type="button"
          onClick={handleQuickNotifyStatus}
          className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[12px] font-medium text-[#0F766E] ring-1 ring-black/5 transition active:scale-95"
        >
          <Bell className="h-3.5 w-3.5" />
          相手に通知
        </button>
      </div>

      {/* Widget 1: Couple Today Status (2-column cards, resettable to 未定) */}
      <section className="grid grid-cols-2 gap-2.5">
        {/* My Status Card */}
        <div className="flex flex-col justify-between rounded-2xl bg-white p-3.5 ring-1 ring-black/4">
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: currentUser.accent_color }}
            />
            <span className="truncate text-[14px] font-semibold text-[#1C1C1E]">
              {currentUser.display_name}
            </span>
          </div>

          <div className="mt-2.5 space-y-1.5">
            {/* 3-state Dinner Selector: いる / 不要 / 未定 */}
            <div>
              <p className="mb-1 px-0.5 text-[10px] font-medium leading-none text-[#8E8E93]">
                夕飯
              </p>
              <div
                role="group"
                aria-label="今日の夕飯"
                className="grid grid-cols-3 gap-0.5 rounded-xl bg-[#F2F2F7] p-0.5 text-[11px] font-medium"
              >
                {(
                  [
                    { id: 'yes', label: 'いる', value: true },
                    { id: 'no', label: '不要', value: false },
                    { id: 'unset', label: '未定', value: null },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateDailyStatus({ dinner_needed: opt.value })}
                    className={`rounded-[9px] py-1.5 transition ${
                      dinnerState === opt.id
                        ? opt.id === 'yes'
                          ? 'bg-[#0F766E] font-semibold text-white shadow-2xs'
                          : 'bg-white font-semibold text-[#1C1C1E] shadow-2xs'
                        : 'text-[#8E8E93]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={openReturnSheet}
              className="flex w-full items-center justify-between rounded-xl bg-[#F2F2F7] px-2.5 py-1.5 text-[12px] transition active:scale-95"
            >
              <span className="text-[#8E8E93]">帰宅</span>
              <span className="truncate font-semibold text-[#1C1C1E] tabular-nums">
                {myStatus?.return_time || '未定'}
              </span>
            </button>
          </div>
        </div>

        {/* Partner Status Card */}
        <div className="flex flex-col justify-between rounded-2xl bg-white p-3.5 ring-1 ring-black/4">
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: partner?.accent_color ?? '#D97757' }}
            />
            <span className="truncate text-[14px] font-semibold text-[#1C1C1E]">
              {partner?.display_name ?? 'パートナー'}
            </span>
          </div>

          {partner ? (
            <div className="mt-3 space-y-1.5">
              <div className="flex items-center justify-between rounded-xl bg-[#F2F2F7]/80 px-2.5 py-1.5 text-[12px]">
                <span className="text-[#8E8E93]">夕飯</span>
                <span className="font-semibold text-[#1C1C1E]">
                  {partnerStatus?.dinner_needed === true
                    ? 'いる'
                    : partnerStatus?.dinner_needed === false
                      ? '不要'
                      : '未定'}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-[#F2F2F7]/80 px-2.5 py-1.5 text-[12px]">
                <span className="text-[#8E8E93]">帰宅</span>
                <span className="truncate font-semibold text-[#1C1C1E] tabular-nums">
                  {partnerStatus?.return_time || '未定'}
                </span>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-[12px] leading-relaxed text-[#8E8E93]">
              設定からパートナーを招待できます
            </p>
          )}
        </div>
      </section>

      {/* Widget 2: Monthly Spending Card */}
      <section>
        <button
          type="button"
          onClick={() => onNavigate('finance')}
          className="block w-full rounded-2xl bg-white p-4 text-left ring-1 ring-black/4 transition active:scale-[0.99]"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#8E8E93]">
              <Wallet className="h-3.5 w-3.5 text-[#0F766E]" />
              <span>{currentMonthNum}月の出費</span>
            </div>
            <div className="flex items-center gap-1 text-[12px] text-[#8E8E93]">
              {monthlyExpense.provisionalCount > 0 && (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-[#B45309]">
                  仮 {monthlyExpense.provisionalCount}件
                </span>
              )}
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
            </div>
          </div>

          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <p className="text-[28px] leading-tight font-bold tracking-tight tabular-nums text-[#1C1C1E]">
              {formatCurrency(monthlyExpense.total)}
            </p>
            <p className="text-[12px] text-[#8E8E93] tabular-nums">
              {monthlyExpense.count}件
              {latestBalance ? ` · 残高 ${formatCurrency(latestBalance.balance)}` : ''}
            </p>
          </div>

          {monthlyExpense.categories.length > 0 ? (
            <>
              <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-[#F2F2F7]">
                {monthlyExpense.categories.slice(0, 5).map((cat) => (
                  <div
                    key={cat.name}
                    style={{
                      width: `${Math.max(cat.ratio, 4)}%`,
                      backgroundColor: cat.color,
                    }}
                    className="h-full first:rounded-l-full last:rounded-r-full"
                  />
                ))}
              </div>

              <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1">
                {monthlyExpense.categories.slice(0, 3).map((cat) => (
                  <div key={cat.name} className="flex items-center gap-1.5 text-[12px]">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: cat.color }}
                    />
                    <span className="text-[#636366]">{cat.name}</span>
                    <span className="font-semibold tabular-nums text-[#1C1C1E]">
                      {formatCurrency(cat.amount)}
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="mt-2 text-[12px] text-[#8E8E93]">
              今月の支出はまだ記録されていません
            </p>
          )}
        </button>
      </section>

      {/* Widget 3: Today's Schedule ONLY */}
      <section className="overflow-hidden rounded-2xl bg-white ring-1 ring-black/4">
        <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#8E8E93]">
            <Calendar className="h-3.5 w-3.5 text-[#0F766E]" />
            <span>今日の予定</span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('calendar')}
            className="inline-flex items-center gap-0.5 text-[12px] font-medium text-[#0F766E]"
          >
            カレンダー
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="border-t border-[#E5E5EA]">
          {todayEvents.length === 0 ? (
            <p className="px-4 py-3.5 text-[13px] text-[#8E8E93]">今日の予定はありません</p>
          ) : (
            todayEvents.map((ev, idx) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onNavigate('calendar')}
                className={`flex w-full items-center gap-3 px-4 py-3 text-left transition active:bg-[#F2F2F7] ${
                  idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                }`}
              >
                <span
                  className={`h-7 w-[3px] shrink-0 rounded-full ${ownerLineColor(ev.owner_type)}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium text-[#1C1C1E]">{ev.title}</p>
                  <p className="mt-0.5 text-[12px] text-[#8E8E93] tabular-nums">
                    {formatTimeRange(ev.start_at, ev.end_at, ev.is_all_day)}
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#C7C7CC]" />
              </button>
            ))
          )}
        </div>
      </section>

      {/* Widget 4: Shopping & Upcoming Tasks */}
      <section className="overflow-hidden rounded-2xl bg-white ring-1 ring-black/4">
        <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
          <h2 className="text-[12px] font-semibold text-[#8E8E93]">
            買い物・期限間近
            {shoppingPending.length > 0 ? ` (${shoppingPending.length})` : ''}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('tasks')}
            className="inline-flex items-center gap-0.5 text-[12px] font-medium text-[#0F766E]"
          >
            すべて
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="border-t border-[#E5E5EA]">
          {shoppingPending.length === 0 && upcomingTasks.length === 0 ? (
            <p className="px-4 py-3.5 text-[13px] text-[#8E8E93]">すべて完了しています</p>
          ) : (
            <>
              {shoppingPending.slice(0, 4).map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleTaskComplete(item.id)}
                  className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition active:bg-[#F2F2F7] ${
                    idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                  }`}
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[#C7C7CC] text-transparent">
                    <Check className="h-3 w-3" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[14px] text-[#1C1C1E]">
                    {item.title}
                  </span>
                  <span className="shrink-0 text-[11px] text-[#8E8E93]">買い物</span>
                </button>
              ))}

              {upcomingTasks.slice(0, 3).map((task, idx) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => onNavigate('tasks')}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition active:bg-[#F2F2F7] ${
                    idx > 0 || shoppingPending.length > 0 ? 'border-t border-[#E5E5EA]' : ''
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate text-[14px] text-[#1C1C1E]">
                    {task.title}
                  </span>
                  <span className="shrink-0 text-[12px] font-medium text-[#D97757] tabular-nums">
                    {task.due_date ? `${formatShortDate(task.due_date)}まで` : ''}
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      </section>

      {/* Return Time Sheet (Slider + 在宅 + 未定に戻す + Free Input) */}
      <BottomSheet
        open={returnSheetOpen}
        onClose={() => setReturnSheetOpen(false)}
        title="帰宅予定"
      >
        <div className="space-y-4">
          {/* Slider Time Picker */}
          <div className="rounded-2xl bg-white p-4">
            <div className="flex items-baseline justify-between">
              <span className="text-[12px] font-medium text-[#8E8E93]">スライドで時間を選択</span>
              <span className="text-[28px] font-bold tracking-tight text-[#0F766E] tabular-nums">
                {formatSliderMinutes(sliderMinutes)}
              </span>
            </div>

            <input
              id="return-time-slider"
              type="range"
              min={SLIDER_MIN}
              max={SLIDER_MAX}
              step={15}
              value={sliderMinutes}
              onChange={(e) => setSliderMinutes(Number(e.target.value))}
              aria-label="帰宅予定時刻スライダー"
              className="mt-4 h-2 w-full cursor-pointer appearance-none rounded-full bg-[#E5E5EA] accent-[#0F766E]"
            />

            <div className="mt-1.5 flex justify-between text-[11px] text-[#8E8E93] tabular-nums">
              {SLIDER_TICKS.map((tick) => (
                <span key={tick}>{tick}</span>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                updateDailyStatus({ return_time: formatSliderMinutes(sliderMinutes) });
                setReturnSheetOpen(false);
              }}
              className="mt-4 h-11 w-full rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white active:scale-[0.99]"
            >
              {formatSliderMinutes(sliderMinutes)} に設定
            </button>
          </div>

          {/* Quick Actions: 在宅 / 未定に戻す */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                updateDailyStatus({ return_time: '在宅' });
                setReturnSheetOpen(false);
              }}
              className={`rounded-xl py-2.5 text-[14px] font-medium transition active:scale-95 ${
                myStatus?.return_time === '在宅'
                  ? 'bg-[#0F766E] text-white'
                  : 'bg-white text-[#1C1C1E]'
              }`}
            >
              在宅
            </button>
            <button
              type="button"
              onClick={() => {
                updateDailyStatus({ return_time: null });
                setReturnSheetOpen(false);
              }}
              className={`rounded-xl py-2.5 text-[14px] font-medium transition active:scale-95 ${
                !myStatus?.return_time
                  ? 'bg-[#1C1C1E] text-white'
                  : 'bg-white text-[#636366]'
              }`}
            >
              未定に戻す
            </button>
          </div>

          {/* Optional Custom Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateDailyStatus({ return_time: customReturn.trim() || null });
              setReturnSheetOpen(false);
            }}
            className="flex gap-2"
          >
            <input
              id="custom-return-time"
              name="customReturnTime"
              type="text"
              value={customReturn}
              onChange={(e) => setCustomReturn(e.target.value)}
              placeholder="自由入力（例: 20:30 駅着）"
              className="flex-1 rounded-xl bg-white px-3.5 py-2.5 text-[14px] outline-none ring-1 ring-black/8 focus:ring-[#0F766E]"
            />
            <button
              type="submit"
              className="rounded-xl bg-white px-4 py-2.5 text-[14px] font-semibold text-[#0F766E] ring-1 ring-black/8"
            >
              保存
            </button>
          </form>
        </div>
      </BottomSheet>
    </div>
  );
}
