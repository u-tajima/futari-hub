import { useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  Check,
  ChevronRight,
  Images,
  Lock,
  Plus,
  Wallet,
} from 'lucide-react';
import {
  addDays,
  doesEventOccurOnDate,
  formatCurrency,
  formatJapaneseDate,
  formatTimeRange,
  getTodayKey,
  getWeekGrid,
} from '../lib/date';
import { useApp } from '../store/AppContext';
import type { TabId } from '../types/models';
import { BottomSheet } from './BottomSheet';

const RETURN_PRESETS = ['18:00頃', '19:00頃', '20:00頃', '21:30以降', '在宅'];

const CATEGORY_COLORS = ['#0F766E', '#3B6EA5', '#D97757', '#8B6F5C', '#9CA3AF'];
const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];

interface HomeViewProps {
  onNavigate: (tab: TabId) => void;
  onOpenAlbum: (albumId?: string) => void;
}

export function HomeView({ onNavigate, onOpenAlbum }: HomeViewProps) {
  const {
    household,
    currentUser,
    partner,
    events,
    dailyStatuses,
    transactions,
    tasks,
    albums,
    albumPhotos,
    updateDailyStatus,
    toggleTaskComplete,
    sendPartnerNotification,
  } = useApp();

  const today = getTodayKey();
  const soonLimit = addDays(today, 3);
  const currentMonthPrefix = today.slice(0, 7);
  const currentMonthNum = Number(today.slice(5, 7));

  const [selectedDay, setSelectedDay] = useState(today);
  const [returnSheetOpen, setReturnSheetOpen] = useState(false);
  const [customReturn, setCustomReturn] = useState('');

  const myStatus = dailyStatuses.find(
    (s) => s.user_id === currentUser.id && s.target_date === today,
  );
  const partnerStatus = partner
    ? dailyStatuses.find((s) => s.user_id === partner.id && s.target_date === today)
    : null;

  const weekDates = useMemo(() => getWeekGrid(today), [today]);

  const weekEventCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of weekDates) {
      map.set(d, events.filter((ev) => doesEventOccurOnDate(ev, d)).length);
    }
    return map;
  }, [events, weekDates]);

  const selectedDayEvents = useMemo(
    () =>
      events
        .filter((ev) => doesEventOccurOnDate(ev, selectedDay))
        .sort((a, b) => a.start_at.localeCompare(b.start_at)),
    [events, selectedDay],
  );

  // 今月の出費サマリー（家計支出＋カテゴリ別構成）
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

  const photoCountByAlbum = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of albumPhotos) {
      map.set(p.album_id, (map.get(p.album_id) ?? 0) + 1);
    }
    return map;
  }, [albumPhotos]);

  const recentAlbums = useMemo(() => albums.slice(0, 6), [albums]);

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
    <div className="space-y-4 px-4 pt-1 pb-8">
      {/* Top Sub-bar */}
      <div className="flex items-center justify-between px-0.5">
        <div>
          <p className="text-[13px] font-medium text-[#8E8E93]">{formatJapaneseDate(today)}</p>
        </div>
        <button
          type="button"
          onClick={handleQuickNotifyStatus}
          className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[12px] font-medium text-[#0F766E] ring-1 ring-black/5 transition active:scale-95"
        >
          <Bell className="h-3.5 w-3.5" />
          相手に通知
        </button>
      </div>

      {/* Widget 1: Couple Today Status (Ienon-style 2-column widget cards) */}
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

          <div className="mt-3 flex flex-col gap-1.5">
            <button
              type="button"
              onClick={handleToggleDinner}
              className={`w-full rounded-xl py-1.5 text-[12px] font-semibold transition active:scale-95 ${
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
              className="w-full rounded-xl bg-[#F2F2F7] py-1.5 text-[12px] font-medium text-[#1C1C1E] transition active:scale-95"
            >
              {myStatus?.return_time || '帰宅未定'}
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
                <span className="truncate font-semibold text-[#1C1C1E]">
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

      {/* Widget 2: Monthly Spending Card (replaces settlement on Home) */}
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

          {/* Stacked Category Composition Bar */}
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

      {/* Widget 3: Week Strip + Day Schedule Card (Ienon-style calendar widget) */}
      <section className="overflow-hidden rounded-2xl bg-white ring-1 ring-black/4">
        <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#8E8E93]">
            <Calendar className="h-3.5 w-3.5 text-[#0F766E]" />
            <span>{selectedDay === today ? '今日の予定' : `${formatShortDate(selectedDay)}の予定`}</span>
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

        {/* 7-day interactive mini strip */}
        <div className="grid grid-cols-7 gap-1 px-3 pb-3">
          {weekDates.map((dKey, idx) => {
            const isSelected = dKey === selectedDay;
            const isToday = dKey === today;
            const evCount = weekEventCounts.get(dKey) ?? 0;
            const dayNum = Number(dKey.slice(8, 10));

            return (
              <button
                key={dKey}
                type="button"
                onClick={() => setSelectedDay(dKey)}
                className={`flex flex-col items-center rounded-xl py-1.5 transition ${
                  isSelected
                    ? 'bg-[#0F766E] text-white'
                    : isToday
                      ? 'bg-[#0F766E]/10 text-[#0F766E]'
                      : 'text-[#1C1C1E] active:bg-[#F2F2F7]'
                }`}
              >
                <span
                  className={`text-[10px] font-medium ${
                    isSelected
                      ? 'text-white/80'
                      : idx === 0
                        ? 'text-[#D97757]'
                        : idx === 6
                          ? 'text-[#3B6EA5]'
                          : 'text-[#8E8E93]'
                  }`}
                >
                  {WEEKDAYS_JA[idx]}
                </span>
                <span className="mt-0.5 text-[14px] font-semibold tabular-nums">{dayNum}</span>
                <span
                  className={`mt-1 h-1 w-1 rounded-full ${
                    evCount > 0
                      ? isSelected
                        ? 'bg-white'
                        : 'bg-[#0F766E]'
                      : 'bg-transparent'
                  }`}
                />
              </button>
            );
          })}
        </div>

        <div className="border-t border-[#E5E5EA]">
          {selectedDayEvents.length === 0 ? (
            <p className="px-4 py-3.5 text-[13px] text-[#8E8E93]">予定はありません</p>
          ) : (
            selectedDayEvents.map((ev, idx) => {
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
                      className={`h-7 w-[3px] shrink-0 rounded-full ${ownerLineColor(ev.owner_type)}`}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-medium text-[#1C1C1E]">
                      {hiddenGoogle ? 'Googleの予定' : ev.title}
                    </p>
                    <p className="mt-0.5 text-[12px] text-[#8E8E93] tabular-nums">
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

      {/* Widget 5: Recent Albums Horizontal Strip (Ienon-style album shelf) */}
      <section>
        <div className="mb-2 flex items-center justify-between px-1">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#8E8E93]">
            <Images className="h-3.5 w-3.5 text-[#0F766E]" />
            <span>アルバム</span>
          </div>
          <button
            type="button"
            onClick={() => onOpenAlbum()}
            className="inline-flex items-center gap-0.5 text-[12px] font-medium text-[#0F766E]"
          >
            すべて
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
          {recentAlbums.map((album) => {
            const count = photoCountByAlbum.get(album.id) ?? 0;
            return (
              <button
                key={album.id}
                type="button"
                onClick={() => onOpenAlbum(album.id)}
                className="w-[152px] shrink-0 overflow-hidden rounded-2xl bg-white text-left ring-1 ring-black/5 transition active:scale-[0.98]"
              >
                <div className="relative aspect-[4/3] w-full bg-[#E8EFEF]">
                  {album.cover_photo_url ? (
                    <img
                      src={album.cover_photo_url}
                      alt={album.title}
                      loading="lazy"
                      className="block h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[#0F766E]/40">
                      <Images className="h-7 w-7" />
                    </div>
                  )}
                  <span className="absolute right-2 bottom-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white tabular-nums backdrop-blur-xs">
                    {count}枚
                  </span>
                </div>
                <div className="px-3 py-2.5">
                  <p className="truncate text-[13px] font-semibold text-[#1C1C1E]">
                    {album.title}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#8E8E93] tabular-nums">
                    {album.album_date ? formatShortDate(album.album_date) : '日付未設定'}
                    {album.linked_event_id ? ' · 予定連携' : ''}
                  </p>
                </div>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => onOpenAlbum()}
            className="flex w-[112px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[#C7C7CC] bg-white/70 p-3 text-[#636366] transition active:scale-[0.98]"
          >
            <Plus className="h-5 w-5 text-[#0F766E]" />
            <span className="text-[12px] font-medium">アルバム</span>
          </button>
        </div>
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
