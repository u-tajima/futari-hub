import { useMemo, useState } from 'react';
import { Bell, Check, ChevronRight, Lock } from 'lucide-react';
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
import { PARTY_LABELS, type TabId } from '../types/models';
import { BottomSheet } from './BottomSheet';

const RETURN_PRESETS = ['18:00頃', '19:00頃', '20:00頃', '21:30以降', '在宅'];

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

  const settlement = useMemo(() => calculateSettlement(transactions), [transactions]);

  const provisionalCount = useMemo(
    () => transactions.filter((t) => t.status === 'provisional').length,
    [transactions],
  );

  const handleToggleDinner = () => {
    updateDailyStatus({ dinner_needed: myStatus?.dinner_needed === true ? false : true });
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

  const ownerLineColor = (owner: 'me' | 'partner' | 'both') => {
    if (owner === 'me') return 'bg-[#0F766E]';
    if (owner === 'partner') return 'bg-[#D97757]';
    return 'bg-[#3B6EA5]';
  };

  const formatShortDate = (dateKey: string) => {
    const [, m, d] = dateKey.split('-').map(Number);
    return `${m}/${d}`;
  };

  return (
    <div className="space-y-5 px-4 pt-1 pb-8">
      {/* Sub-header */}
      <div className="flex items-center justify-between px-0.5">
        <p className="text-[13px] font-medium text-[#8E8E93]">{formatJapaneseDate(today)}</p>
        <button
          type="button"
          onClick={handleQuickNotifyStatus}
          className="inline-flex items-center gap-1 text-[13px] font-medium text-[#0F766E] active:opacity-60"
        >
          <Bell className="h-3.5 w-3.5" />
          相手に通知
        </button>
      </div>

      {/* Section 1: Quick Status */}
      <section>
        <div className="overflow-hidden rounded-2xl bg-white">
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: currentUser.accent_color }}
              />
              <span className="text-[15px] font-semibold text-[#1C1C1E]">
                {currentUser.display_name}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleDinner}
                className={`rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition active:scale-95 ${
                  myStatus?.dinner_needed === true
                    ? 'bg-[#0F766E] text-white'
                    : 'bg-[#F2F2F7] text-[#3C3C43]'
                }`}
              >
                {myStatus?.dinner_needed === true
                  ? '夕飯 いる'
                  : myStatus?.dinner_needed === false
                    ? '夕飯 不要'
                    : '夕飯 未定'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setCustomReturn(myStatus?.return_time ?? '');
                  setReturnSheetOpen(true);
                }}
                className="rounded-lg bg-[#F2F2F7] px-2.5 py-1.5 text-[13px] font-medium text-[#1C1C1E] transition active:scale-95"
              >
                {myStatus?.return_time || '帰宅未定'}
              </button>
            </div>
          </div>

          {partner && (
            <div className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: partner.accent_color }}
                />
                <span className="text-[15px] font-medium text-[#1C1C1E]">
                  {partner.display_name}
                </span>
              </div>
              <p className="text-[13px] text-[#8E8E93]">
                {partnerStatus?.dinner_needed === true
                  ? '夕飯 いる'
                  : partnerStatus?.dinner_needed === false
                    ? '夕飯 不要'
                    : '夕飯 未定'}
                {' · '}
                {partnerStatus?.return_time || '帰宅未定'}
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Section 2: Today's Schedule */}
      <section>
        <div className="mb-1.5 flex items-center justify-between px-1">
          <h2 className="text-[13px] font-semibold text-[#8E8E93]">今日の予定</h2>
          <button
            type="button"
            onClick={() => onNavigate('calendar')}
            className="text-[13px] font-medium text-[#0F766E]"
          >
            カレンダー
          </button>
        </div>

        <div className="overflow-hidden rounded-2xl bg-white">
          {todayEvents.length === 0 ? (
            <p className="px-4 py-4 text-[14px] text-[#8E8E93]">予定はありません</p>
          ) : (
            todayEvents.map((ev, idx) => {
              const hiddenGoogle = ev.source === 'google' && !ev.is_details_revealed;
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onNavigate('calendar')}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left transition active:bg-[#F2F2F7] ${
                    idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                  }`}
                >
                  {hiddenGoogle ? (
                    <Lock className="h-4 w-4 shrink-0 text-[#8E8E93]" />
                  ) : (
                    <span
                      className={`h-8 w-[3px] shrink-0 rounded-full ${ownerLineColor(ev.owner_type)}`}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-medium text-[#1C1C1E]">
                      {hiddenGoogle ? 'Googleの予定' : ev.title}
                    </p>
                    <p className="mt-0.5 text-[12px] text-[#8E8E93]">
                      {formatTimeRange(ev.start_at, ev.end_at, ev.is_all_day)}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#C7C7CC]" />
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Section 3: Shopping & Upcoming */}
      <section>
        <div className="mb-1.5 flex items-center justify-between px-1">
          <h2 className="text-[13px] font-semibold text-[#8E8E93]">買い物・期限間近</h2>
          <button
            type="button"
            onClick={() => onNavigate('tasks')}
            className="text-[13px] font-medium text-[#0F766E]"
          >
            すべて
          </button>
        </div>

        <div className="overflow-hidden rounded-2xl bg-white">
          {shoppingPending.length === 0 && upcomingTasks.length === 0 ? (
            <p className="px-4 py-4 text-[14px] text-[#8E8E93]">すべて完了しています</p>
          ) : (
            <>
              {shoppingPending.slice(0, 4).map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleTaskComplete(item.id)}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left transition active:bg-[#F2F2F7] ${
                    idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                  }`}
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[#C7C7CC] text-transparent">
                    <Check className="h-3 w-3" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[15px] text-[#1C1C1E]">
                    {item.title}
                  </span>
                  <span className="shrink-0 text-[12px] text-[#8E8E93]">買い物</span>
                </button>
              ))}

              {upcomingTasks.slice(0, 3).map((task, idx) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => onNavigate('tasks')}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition active:bg-[#F2F2F7] ${
                    idx > 0 || shoppingPending.length > 0 ? 'border-t border-[#E5E5EA]' : ''
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate text-[15px] text-[#1C1C1E]">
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

      {/* Section 4: Settlement (Husband / Wife / House) */}
      <section>
        <div className="mb-1.5 flex items-center justify-between px-1">
          <h2 className="text-[13px] font-semibold text-[#8E8E93]">未精算の立替</h2>
          {provisionalCount > 0 && (
            <span className="text-[12px] text-[#8E8E93]">仮計上 {provisionalCount}件</span>
          )}
        </div>

        <button
          type="button"
          onClick={() => onNavigate('finance')}
          className="flex w-full items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3.5 text-left transition active:bg-[#F2F2F7]"
        >
          <div className="min-w-0 flex-1 space-y-1">
            {settlement.transfers.length === 0 ? (
              <p className="text-[15px] font-medium text-[#1C1C1E]">未精算の立替はありません</p>
            ) : (
              settlement.transfers.map((tr) => (
                <div
                  key={`${tr.from}-${tr.to}`}
                  className="flex items-baseline justify-between gap-2"
                >
                  <span className="text-[14px] text-[#636366]">
                    {PARTY_LABELS[tr.from]} → {PARTY_LABELS[tr.to]}
                  </span>
                  <span className="text-[18px] font-bold tabular-nums text-[#1C1C1E]">
                    {formatCurrency(tr.amount)}
                  </span>
                </div>
              ))
            )}
          </div>
          <ChevronRight className="h-5 w-5 shrink-0 text-[#C7C7CC]" />
        </button>
      </section>

      {/* Return Time Sheet */}
      <BottomSheet
        open={returnSheetOpen}
        onClose={() => setReturnSheetOpen(false)}
        title="帰宅予定"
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
                className={`rounded-xl py-2.5 text-[13px] font-medium transition active:scale-95 ${
                  myStatus?.return_time === preset
                    ? 'bg-[#0F766E] text-white'
                    : 'bg-white text-[#1C1C1E]'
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
              className="rounded-xl bg-[#0F766E] px-4 py-2.5 text-[14px] font-semibold text-white"
            >
              保存
            </button>
          </form>
        </div>
      </BottomSheet>
    </div>
  );
}
