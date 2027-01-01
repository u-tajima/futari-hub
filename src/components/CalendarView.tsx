import { useMemo, useRef, useState } from 'react';
import {
  CalendarSync,
  Check,
  ChevronLeft,
  ChevronRight,
  Images,
  Plus,
  RefreshCw,
  Repeat,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  addDays,
  doesEventOccurOnDate,
  formatJapaneseDate,
  formatTimeRange,
  getMonthGrid,
  getTodayKey,
  getWeekGrid,
  toDateKey,
} from '../lib/date';
import { parseIcsCalendar } from '../lib/icsParser';
import { useApp } from '../store/AppContext';
import type { CalendarEvent, EventRecurrence, OwnerType, TaskRecurrence } from '../types/models';
import { BottomSheet } from './BottomSheet';
import { LinkifiedText } from './LinkifiedText';

const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'];

const TASK_RECURRENCE_LABEL: Record<TaskRecurrence, string> = {
  none: '',
  daily: '毎日',
  weekly: '毎週',
  biweekly: '隔週',
  monthly: '毎月',
};

const RECURRENCE_LABEL: Record<EventRecurrence, string> = {
  none: '繰り返しなし',
  weekly: '毎週',
  monthly: '毎月',
  yearly: '毎年',
};

export function CalendarView({ onOpenAlbum }: { onOpenAlbum?: (albumId?: string) => void }) {
  const {
    users,
    currentUser,
    partner,
    events,
    tasks,
    albums,
    addEvent,
    updateEvent,
    deleteEvent,
    toggleTaskComplete,
    addAlbum,
    connectGoogleCalendar,
    syncGoogleCalendarApi,
    disconnectGoogleCalendar,
    importGoogleEvents,
    syncGoogleCalendarByUrl,
  } = useApp();

  const today = getTodayKey();
  const [icalUrlInput, setIcalUrlInput] = useState('');
  const [syncingUrl, setSyncingUrl] = useState(false);
  const [syncingApi, setSyncingApi] = useState(false);
  const [syncNewToGoogle, setSyncNewToGoogle] = useState(false);

  // 横スワイプで前後の週・月へ移動
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const touchRef = useRef<{
    startX: number;
    startY: number;
    axis: 'none' | 'x' | 'y';
  } | null>(null);

  // デフォルトは「週」表示
  const [viewMode, setViewMode] = useState<'week' | 'month'>('week');
  const [selectedDate, setSelectedDate] = useState(today);
  const [cursorYear, setCursorYear] = useState(() => Number(today.slice(0, 4)));
  const [cursorMonth, setCursorMonth] = useState(() => Number(today.slice(5, 7)) - 1);

  // Sheets
  const [editorOpen, setEditorOpen] = useState(false);
  const [googleSheetOpen, setGoogleSheetOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);

  // Editor form states
  const [title, setTitle] = useState('');
  const [ownerType, setOwnerType] = useState<OwnerType>('both');
  const [dateStr, setDateStr] = useState(today);
  const [isAllDay, setIsAllDay] = useState(false);
  const [startTime, setStartTime] = useState('19:00');
  const [endTime, setEndTime] = useState('20:00');
  const [recurrence, setRecurrence] = useState<EventRecurrence>('none');
  const [memo, setMemo] = useState('');

  const weekDays = useMemo(() => getWeekGrid(selectedDate), [selectedDate]);
  const monthDays = useMemo(() => getMonthGrid(cursorYear, cursorMonth), [cursorYear, cursorMonth]);

  const visibleMonthDays = useMemo(() => {
    const lastRowAllOther = monthDays
      .slice(35)
      .every((d) => Number(d.slice(5, 7)) - 1 !== cursorMonth);
    return lastRowAllOther ? monthDays.slice(0, 35) : monthDays;
  }, [monthDays, cursorMonth]);

  const tasksWithDue = useMemo(
    () => tasks.filter((t) => t.list_type !== 'shopping' && t.due_date && !t.is_completed),
    [tasks],
  );

  const weekEventsMap = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const day of weekDays) {
      const dayEvents = events
        .filter((ev) => doesEventOccurOnDate(ev, day))
        .sort((a, b) => a.start_at.localeCompare(b.start_at));
      map.set(day, dayEvents);
    }
    return map;
  }, [weekDays, events]);

  const monthEventsMap = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const day of visibleMonthDays) {
      const dayEvents = events
        .filter((ev) => doesEventOccurOnDate(ev, day))
        .sort((a, b) => a.start_at.localeCompare(b.start_at));
      map.set(day, dayEvents);
    }
    return map;
  }, [visibleMonthDays, events]);

  const albumCountByEvent = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of albums) {
      if (a.linked_event_id) {
        map.set(a.linked_event_id, (map.get(a.linked_event_id) ?? 0) + 1);
      }
    }
    return map;
  }, [albums]);

  const selectedDayEvents = useMemo(
    () =>
      events
        .filter((ev) => doesEventOccurOnDate(ev, selectedDate))
        .sort((a, b) => a.start_at.localeCompare(b.start_at)),
    [events, selectedDate],
  );

  const selectedDayTasks = useMemo(
    () => tasksWithDue.filter((t) => t.due_date === selectedDate),
    [tasksWithDue, selectedDate],
  );

  const shiftPeriod = (dir: -1 | 1) => {
    if (viewMode === 'week') {
      const next = addDays(selectedDate, dir * 7);
      setSelectedDate(next);
      setCursorYear(Number(next.slice(0, 4)));
      setCursorMonth(Number(next.slice(5, 7)) - 1);
      return;
    }
    const dt = new Date(cursorYear, cursorMonth + dir, 1);
    setCursorYear(dt.getFullYear());
    setCursorMonth(dt.getMonth());
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    touchRef.current = { startX: t.clientX, startY: t.clientY, axis: 'none' };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const state = touchRef.current;
    if (!state || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - state.startX;
    const dy = t.clientY - state.startY;
    if (state.axis === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      state.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
    }
    if (state.axis === 'x') {
      setSwipeOffsetX(Math.max(-56, Math.min(56, dx * 0.45)));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const state = touchRef.current;
    touchRef.current = null;
    if (state && state.axis === 'x') {
      const t = e.changedTouches[0];
      const dx = t.clientX - state.startX;
      if (dx <= -45) shiftPeriod(1);
      else if (dx >= 45) shiftPeriod(-1);
    }
    setSwipeOffsetX(0);
  };

  const openNewEvent = (targetDate = selectedDate) => {
    setEditingEvent(null);
    setSyncNewToGoogle(Boolean(currentUser.google_connected));
    setTitle('');
    setOwnerType('both');
    setDateStr(targetDate);
    setIsAllDay(false);
    setStartTime('19:00');
    setEndTime('20:00');
    setRecurrence('none');
    setMemo('');
    setEditorOpen(true);
  };

  const openEditEvent = (ev: CalendarEvent) => {
    const start = new Date(ev.start_at);
    const end = ev.end_at ? new Date(ev.end_at) : null;
    setEditingEvent(ev);
    setTitle(ev.title);
    setOwnerType(ev.owner_type);
    setDateStr(toDateKey(start));
    setIsAllDay(ev.is_all_day);
    setStartTime(
      `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`,
    );
    setEndTime(
      end
        ? `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`
        : '20:00',
    );
    setRecurrence(ev.recurrence_rule);
    setMemo(ev.memo ?? '');
    setEditorOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const startIso = isAllDay
      ? `${dateStr}T00:00:00+09:00`
      : `${dateStr}T${startTime}:00+09:00`;
    const endIso = isAllDay ? null : `${dateStr}T${endTime}:00+09:00`;

    if (editingEvent) {
      updateEvent(editingEvent.id, {
        title: title.trim(),
        google_raw_title: editingEvent.source === 'google' ? title.trim() : editingEvent.google_raw_title,
        google_raw_memo: editingEvent.source === 'google' ? (memo.trim() || null) : editingEvent.google_raw_memo,
        owner_type: ownerType,
        start_at: startIso,
        end_at: endIso,
        is_all_day: isAllDay,
        recurrence_rule: recurrence,
        memo: memo.trim() || null,
        is_details_revealed: true,
      });
    } else {
      addEvent(
        {
          title: title.trim(),
          owner_type: ownerType,
          start_at: startIso,
          end_at: endIso,
          is_all_day: isAllDay,
          recurrence_rule: recurrence,
          memo: memo.trim() || null,
        },
        { syncToGoogle: syncNewToGoogle },
      );
    }
    setEditorOpen(false);
  };

  const handleIcsUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseIcsCalendar(text);
    importGoogleEvents(parsed);
    e.target.value = '';
  };

  const handleLoadSampleGoogle = () => {
    importGoogleEvents([
      {
        title: '社内プロジェクト定例',
        startAt: `${addDays(today, 2)}T15:00:00+09:00`,
        endAt: `${addDays(today, 2)}T16:00:00+09:00`,
        isAllDay: false,
        memo: 'オンライン会議（Zoom）',
      },
      {
        title: '同期と軽めの飲み会',
        startAt: `${addDays(today, 3)}T19:00:00+09:00`,
        endAt: `${addDays(today, 3)}T21:00:00+09:00`,
        isAllDay: false,
        memo: '新宿西口 / 夕飯不要',
      },
    ]);
  };

  const ownerMeta = (owner: OwnerType) => {
    if (owner === 'me') return { label: currentUser.display_name, color: 'bg-[#0F766E]' };
    if (owner === 'partner') return { label: partner?.display_name ?? '相手', color: 'bg-[#D97757]' };
    return { label: 'ふたり', color: 'bg-[#3B6EA5]' };
  };

  const eventChipClass = (ev: CalendarEvent) => {
    if (ev.owner_type === 'me') return 'bg-[#0F766E]/14 text-[#0A5952]';
    if (ev.owner_type === 'partner') return 'bg-[#D97757]/16 text-[#A84A2C]';
    return 'bg-[#3B6EA5]/15 text-[#275180]';
  };

  const renderDayChips = (dayEvents: CalendarEvent[], maxItems: number) => {
    if (dayEvents.length === 0) return null;
    const visible = dayEvents.slice(0, maxItems);
    const overflow = dayEvents.length - visible.length;

    return (
      <div className="mt-1 flex w-full flex-col gap-[2px]">
        {visible.map((ev) => (
          <span
            key={ev.id}
            className={`block w-full truncate rounded-[4px] px-[3px] py-[1px] text-left text-[10px] leading-[1.3] font-medium ${eventChipClass(ev)}`}
          >
            {ev.title}
          </span>
        ))}
        {overflow > 0 && (
          <span className="text-center text-[9px] leading-tight font-medium text-[#8E8E93] tabular-nums">
            +{overflow}
          </span>
        )}
      </div>
    );
  };

  const handleSelectDate = (day: string) => {
    setSelectedDate(day);
    setCursorYear(Number(day.slice(0, 4)));
    setCursorMonth(Number(day.slice(5, 7)) - 1);
  };

  const periodHeading = useMemo(() => {
    if (viewMode === 'month') {
      return `${cursorYear}年${cursorMonth + 1}月`;
    }
    const first = weekDays[0];
    const last = weekDays[6];
    const [, fm, fd] = first.split('-').map(Number);
    const [, lm, ld] = last.split('-').map(Number);
    return fm === lm ? `${fm}月${fd}日 – ${ld}日` : `${fm}/${fd} – ${lm}/${ld}`;
  }, [viewMode, cursorYear, cursorMonth, weekDays]);

  return (
    <div className="pb-8">
      {/* Unified Compact Calendar Toolbar */}
      <section className="sticky top-0 z-10 border-b border-[#E5E5EA] bg-white/95 px-3 py-2.5 backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => shiftPeriod(-1)}
              aria-label="前の期間"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#3C3C43] active:bg-[#F2F2F7]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <h2 className="min-w-[104px] text-center text-[14px] font-semibold tabular-nums text-[#1C1C1E]">
              {periodHeading}
            </h2>
            <button
              type="button"
              onClick={() => shiftPeriod(1)}
              aria-label="次の期間"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#3C3C43] active:bg-[#F2F2F7]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setGoogleSheetOpen(true)}
              aria-label="Googleカレンダー連携"
              className="relative flex h-8 items-center gap-1 rounded-lg bg-[#F2F2F7] px-2.5 text-[12px] font-medium text-[#1C1C1E] active:scale-95"
            >
              <CalendarSync className="h-3.5 w-3.5 text-[#3B6EA5]" />
              <span>Google</span>
            </button>

            <div className="inline-flex rounded-lg bg-[#F2F2F7] p-0.5 text-[12px] font-medium">
              <button
                type="button"
                onClick={() => setViewMode('week')}
                className={`rounded-md px-2 py-1 transition ${
                  viewMode === 'week' ? 'bg-white text-[#1C1C1E] shadow-2xs' : 'text-[#8E8E93]'
                }`}
              >
                週
              </button>
              <button
                type="button"
                onClick={() => setViewMode('month')}
                className={`rounded-md px-2 py-1 transition ${
                  viewMode === 'month' ? 'bg-white text-[#1C1C1E] shadow-2xs' : 'text-[#8E8E93]'
                }`}
              >
                月
              </button>
            </div>

            <button
              type="button"
              onClick={() => openNewEvent(selectedDate)}
              aria-label="予定を追加"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0F766E] text-white active:scale-95"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* WEEK VIEW (Swipe left/right to move week) */}
      {viewMode === 'week' && (
        <section
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={() => {
            touchRef.current = null;
            setSwipeOffsetX(0);
          }}
          className="touch-pan-y overflow-hidden border-b border-[#E5E5EA] bg-white px-1.5 pt-2 pb-2.5"
        >
          <div
            style={{
              transform: swipeOffsetX ? `translate3d(${swipeOffsetX}px, 0, 0)` : undefined,
              transition: swipeOffsetX === 0 ? 'transform 180ms ease-out' : undefined,
            }}
            className="grid grid-cols-7 divide-x divide-[#F2F2F7]"
          >
            {weekDays.map((day, idx) => {
              const isSelected = day === selectedDate;
              const isToday = day === today;
              const dayNum = Number(day.slice(8, 10));
              const dayEvents = weekEventsMap.get(day) ?? [];

              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => handleSelectDate(day)}
                  className={`flex min-h-[118px] min-w-0 flex-col items-center rounded-xl px-[2px] py-1.5 transition ${
                    isSelected ? 'bg-[#0F766E]/[0.07]' : 'active:bg-[#F2F2F7]'
                  }`}
                >
                  <span
                    className={`text-[10px] font-medium ${
                      idx === 5
                        ? 'text-[#3B6EA5]'
                        : idx === 6
                          ? 'text-[#D9534F]'
                          : 'text-[#8E8E93]'
                    }`}
                  >
                    {WEEKDAYS[idx]}
                  </span>
                  <span
                    className={`mt-0.5 flex h-6 w-6 items-center justify-center rounded-full text-[13px] tabular-nums transition ${
                      isSelected
                        ? 'bg-[#0F766E] font-semibold text-white'
                        : isToday
                          ? 'bg-[#0F766E]/12 font-semibold text-[#0F766E]'
                          : 'font-medium text-[#1C1C1E]'
                    }`}
                  >
                    {dayNum}
                  </span>

                  {renderDayChips(dayEvents, 5)}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* MONTH VIEW (Swipe left/right to move month) */}
      {viewMode === 'month' && (
        <section
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={() => {
            touchRef.current = null;
            setSwipeOffsetX(0);
          }}
          className="touch-pan-y overflow-hidden border-b border-[#E5E5EA] bg-white px-1.5 pt-2 pb-2"
        >
          <div
            style={{
              transform: swipeOffsetX ? `translate3d(${swipeOffsetX}px, 0, 0)` : undefined,
              transition: swipeOffsetX === 0 ? 'transform 180ms ease-out' : undefined,
            }}
          >
            <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-medium">
              {WEEKDAYS.map((w, i) => (
                <span
                  key={w}
                  className={
                    i === 5 ? 'text-[#3B6EA5]' : i === 6 ? 'text-[#D9534F]' : 'text-[#8E8E93]'
                  }
                >
                  {w}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-7 border-t border-[#F2F2F7]">
              {visibleMonthDays.map((day) => {
                const isSelected = day === selectedDate;
                const isToday = day === today;
                const isCurrentMonth = Number(day.slice(5, 7)) - 1 === cursorMonth;
                const dayEvents = monthEventsMap.get(day) ?? [];
                const dayNum = Number(day.slice(8, 10));

                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => handleSelectDate(day)}
                    className={`flex min-h-[76px] min-w-0 flex-col items-center border-b border-[#F2F2F7] px-[2px] py-1 transition ${
                      isSelected ? 'rounded-lg bg-[#0F766E]/[0.07]' : 'active:bg-[#F2F2F7]'
                    }`}
                  >
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-[12px] tabular-nums transition ${
                        isSelected
                          ? 'bg-[#0F766E] font-semibold text-white'
                          : isToday
                            ? 'bg-[#0F766E]/12 font-semibold text-[#0F766E]'
                            : isCurrentMonth
                              ? 'font-medium text-[#1C1C1E]'
                              : 'text-[#C7C7CC]'
                      }`}
                    >
                      {dayNum}
                    </span>

                    {renderDayChips(dayEvents, 3)}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* SELECTED DAY DETAIL PANEL (Shared by both Week & Month views) */}
      <section className="px-4 pt-4">
        <div className="mb-2 flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <h3 className="text-[14px] font-semibold text-[#1C1C1E]">
              {formatJapaneseDate(selectedDate)}
            </h3>
            {selectedDate !== today && (
              <button
                type="button"
                onClick={() => handleSelectDate(today)}
                className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-[#0F766E] ring-1 ring-black/6"
              >
                今日へ
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => openNewEvent(selectedDate)}
            className="text-[13px] font-medium text-[#0F766E]"
          >
            + 予定を追加
          </button>
        </div>

        <div className="overflow-hidden rounded-2xl bg-white ring-1 ring-black/4">
          {selectedDayEvents.length === 0 && selectedDayTasks.length === 0 ? (
            <button
              type="button"
              onClick={() => openNewEvent(selectedDate)}
              className="flex w-full items-center justify-between px-4 py-4 text-left text-[14px] text-[#8E8E93] active:bg-[#F2F2F7]"
            >
              <span>この日の予定はありません</span>
              <span className="text-[12px] font-medium text-[#0F766E]">追加</span>
            </button>
          ) : (
            <>
              {selectedDayEvents.map((ev, idx) => {
                const st = ownerMeta(ev.owner_type);
                const linkedAlbumsCount = albumCountByEvent.get(ev.id) ?? 0;

                return (
                  <div
                    key={ev.id}
                    className={`flex items-center gap-3 px-4 py-3 ${
                      idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => openEditEvent(ev)}
                      className="flex min-w-0 flex-1 items-start gap-3 text-left"
                    >
                      <span
                        className={`mt-1 h-9 w-[3px] shrink-0 rounded-full ${st.color}`}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] font-medium text-[#1C1C1E]">{ev.title}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-[#8E8E93]">
                          <span className="tabular-nums">
                            {formatTimeRange(ev.start_at, ev.end_at, ev.is_all_day)}
                          </span>
                          <span>· {st.label}</span>
                          {ev.recurrence_rule !== 'none' && (
                            <span className="inline-flex items-center gap-0.5">
                              <Repeat className="h-3 w-3" />
                              {RECURRENCE_LABEL[ev.recurrence_rule]}
                            </span>
                          )}
                          {linkedAlbumsCount > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[#0F766E]">
                              <Images className="h-3 w-3" />
                              アルバム
                            </span>
                          )}
                        </div>
                        {ev.memo && (
                          <p className="mt-1 text-[12px] text-[#636366]">
                            <LinkifiedText text={ev.memo} />
                          </p>
                        )}
                      </div>
                    </button>
                  </div>
                );
              })}

              {selectedDayTasks.map((task, idx) => {
                const assigneeName = task.assignee_id
                  ? users.find((u) => u.id === task.assignee_id)?.display_name
                  : null;
                const recLabel =
                  task.recurrence_rule && task.recurrence_rule !== 'none'
                    ? TASK_RECURRENCE_LABEL[task.recurrence_rule]
                    : '';

                return (
                  <div
                    key={task.id}
                    className={`flex items-start gap-3 px-4 py-3 ${
                      idx > 0 || selectedDayEvents.length > 0 ? 'border-t border-[#E5E5EA]' : ''
                    }`}
                  >
                    <span className="mt-1 h-9 w-[3px] shrink-0 rounded-full bg-[#C68B2C]" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-medium text-[#1C1C1E]">{task.title}</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-[#8E8E93]">
                        <span>タスク期限</span>
                        {assigneeName && <span>· {assigneeName}</span>}
                        {recLabel && (
                          <span className="inline-flex items-center gap-0.5">
                            <Repeat className="h-3 w-3" />
                            {recLabel}
                          </span>
                        )}
                      </div>
                      {task.memo && (
                        <p className="mt-1 text-[12px] text-[#636366]">
                          <LinkifiedText text={task.memo} />
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleTaskComplete(task.id)}
                      aria-label={`${task.title}を完了にする`}
                      className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[#C7C7CC] text-transparent transition active:border-[#0F766E] active:bg-[#0F766E]/10"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </section>

      {/* SHEET 1: Event Editor */}
      <BottomSheet
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingEvent ? '予定を編集' : '新しい予定'}
        footer={
          <div className="flex items-center gap-2">
            {editingEvent && (
              <button
                type="button"
                onClick={() => {
                  deleteEvent(editingEvent.id);
                  setEditorOpen(false);
                }}
                aria-label="予定を削除"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-[#D9534F]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="submit"
              form="event-editor-form"
              className="h-11 flex-1 rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white"
            >
              {editingEvent ? '保存' : '追加'}
            </button>
          </div>
        }
      >
        <form id="event-editor-form" onSubmit={handleSave} className="space-y-4">
          {editingEvent?.google_event_id && (
            <p className="rounded-xl bg-white px-3.5 py-2 text-[12px] text-[#3B6EA5]">
              Googleカレンダー連携済み（変更・削除はGoogle側にも自動反映されます）
            </p>
          )}

          {!editingEvent && currentUser.google_connected && (
            <label
              htmlFor="ev-sync-google"
              className="flex items-center justify-between rounded-2xl bg-white px-4 py-3 text-[14px]"
            >
              <span>Googleカレンダーにも登録</span>
              <input
                id="ev-sync-google"
                name="syncNewToGoogle"
                type="checkbox"
                checked={syncNewToGoogle}
                onChange={(e) => setSyncNewToGoogle(e.target.checked)}
                className="h-4 w-4 accent-[#0F766E]"
              />
            </label>
          )}

            <div className="overflow-hidden rounded-2xl bg-white">
              <input
                id="ev-title"
                name="title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="タイトル"
                className="w-full px-4 py-3 text-[15px] outline-none"
                required
              />
              <div className="border-t border-[#E5E5EA] px-4 py-2.5">
                <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-[#F2F2F7] p-0.5 text-[12px] font-medium">
                  {(
                    [
                      { id: 'me', label: currentUser.display_name },
                      { id: 'partner', label: partner?.display_name ?? '相手' },
                      { id: 'both', label: 'ふたり' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setOwnerType(opt.id)}
                      className={`rounded-md py-1.5 transition ${
                        ownerType === opt.id
                          ? 'bg-white font-semibold text-[#1C1C1E] shadow-2xs'
                          : 'text-[#8E8E93]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl bg-white">
              <label
                htmlFor="ev-allday"
                className="flex items-center justify-between px-4 py-3 text-[14px]"
              >
                <span>終日</span>
                <input
                  id="ev-allday"
                  name="isAllDay"
                  type="checkbox"
                  checked={isAllDay}
                  onChange={(e) => setIsAllDay(e.target.checked)}
                  className="h-4 w-4 accent-[#0F766E]"
                />
              </label>

              <div className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-2.5 text-[14px]">
                <label htmlFor="ev-date" className="text-[#8E8E93]">
                  日付
                </label>
                <input
                  id="ev-date"
                  name="date"
                  type="date"
                  value={dateStr}
                  onChange={(e) => setDateStr(e.target.value)}
                  className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[14px] outline-none"
                  required
                />
              </div>

              {!isAllDay && (
                <div className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-2.5 text-[14px]">
                  <span className="text-[#8E8E93]">時間</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="ev-start"
                      name="startTime"
                      type="time"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      aria-label="開始時刻"
                      className="rounded-lg bg-[#F2F2F7] px-2 py-1 text-[14px] outline-none"
                    />
                    <span className="text-[#8E8E93]">–</span>
                    <input
                      id="ev-end"
                      name="endTime"
                      type="time"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      aria-label="終了時刻"
                      className="rounded-lg bg-[#F2F2F7] px-2 py-1 text-[14px] outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-2.5 text-[14px]">
                <label htmlFor="ev-rec" className="text-[#8E8E93]">
                  繰り返し
                </label>
                <select
                  id="ev-rec"
                  name="recurrence"
                  value={recurrence}
                  onChange={(e) => setRecurrence(e.target.value as EventRecurrence)}
                  className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[14px] outline-none"
                >
                  <option value="none">なし</option>
                  <option value="weekly">毎週</option>
                  <option value="monthly">毎月</option>
                  <option value="yearly">毎年</option>
                </select>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl bg-white">
              <textarea
                id="ev-memo"
                name="memo"
                rows={3}
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="メモ・URL"
                className="w-full px-4 py-3 text-[14px] outline-none"
              />
            </div>

            {/* Linked Albums (Cross-feature integration) */}
            {editingEvent && onOpenAlbum && (
              <div className="space-y-1.5">
                <p className="px-1 text-[12px] font-semibold text-[#8E8E93]">関連アルバム</p>
                <div className="overflow-hidden rounded-2xl bg-white">
                  {albums
                    .filter((a) => a.linked_event_id === editingEvent.id)
                    .map((alb, idx) => (
                      <button
                        key={alb.id}
                        type="button"
                        onClick={() => {
                          setEditorOpen(false);
                          onOpenAlbum(alb.id);
                        }}
                        className={`flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition active:bg-[#F2F2F7] ${
                          idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Images className="h-4 w-4 shrink-0 text-[#0F766E]" />
                          <span className="truncate text-[14px] font-medium text-[#1C1C1E]">
                            {alb.title}
                          </span>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-[#C7C7CC]" />
                      </button>
                    ))}
                  <button
                    type="button"
                    onClick={() => {
                      const created = addAlbum({
                        title: editingEvent.title,
                        album_date: editingEvent.start_at.slice(0, 10),
                        linked_event_id: editingEvent.id,
                      });
                      setEditorOpen(false);
                      if (created) onOpenAlbum(created.id);
                    }}
                    className={`flex w-full items-center gap-2 px-4 py-3 text-[13px] font-semibold text-[#0F766E] transition active:bg-[#F2F2F7] ${
                      albums.some((a) => a.linked_event_id === editingEvent.id)
                        ? 'border-t border-[#E5E5EA]'
                        : ''
                    }`}
                  >
                    <Plus className="h-4 w-4" />
                    この予定のアルバムを作成
                  </button>
                </div>
              </div>
            )}
          </form>
      </BottomSheet>

      {/* SHEET 2: Google Calendar OAuth Bidirectional Sync */}
      <BottomSheet
        open={googleSheetOpen}
        onClose={() => setGoogleSheetOpen(false)}
        title="Googleカレンダー連携"
        subtitle="表示・編集・削除を双方向同期"
      >
        <div className="space-y-4">
          {/* OAuth 2.0 Bidirectional Connection Card */}
          <section className="rounded-2xl bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[12px] font-medium text-[#8E8E93]">Googleアカウント連携（表示・編集）</p>
                <p className="mt-0.5 truncate text-[15px] font-semibold text-[#1C1C1E]">
                  {currentUser.google_connected
                    ? (currentUser.google_email || 'Googleカレンダー連携中')
                    : '未連携'}
                </p>
              </div>
              {currentUser.google_connected && (
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#0F766E]" />
              )}
            </div>

            {currentUser.google_connected ? (
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  disabled={syncingApi}
                  onClick={async () => {
                    setSyncingApi(true);
                    await syncGoogleCalendarApi();
                    setSyncingApi(false);
                  }}
                  className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0F766E] text-[13px] font-semibold text-white disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${syncingApi ? 'animate-spin' : ''}`} />
                  {syncingApi ? '同期中...' : '今すぐ同期'}
                </button>
                <button
                  type="button"
                  onClick={() => void disconnectGoogleCalendar()}
                  className="h-10 rounded-xl bg-[#F2F2F7] px-3.5 text-[13px] font-medium text-[#D9534F]"
                >
                  解除
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void connectGoogleCalendar()}
                className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3B6EA5] text-[14px] font-semibold text-white active:scale-[0.99]"
              >
                <CalendarSync className="h-4 w-4" />
                Googleアカウントと連携する
              </button>
            )}
          </section>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!icalUrlInput.trim()) return;
              setSyncingUrl(true);
              const ok = await syncGoogleCalendarByUrl(icalUrlInput.trim());
              setSyncingUrl(false);
              if (ok) setIcalUrlInput('');
            }}
            className="space-y-2 rounded-2xl bg-white p-3.5"
          >
            <label htmlFor="google-ical-url" className="block text-[12px] font-medium text-[#8E8E93]">
              Googleカレンダー iCal 非公開URL（自動同期）
            </label>
            <div className="flex gap-2">
              <input
                id="google-ical-url"
                name="googleIcalUrl"
                type="url"
                value={icalUrlInput}
                onChange={(e) => setIcalUrlInput(e.target.value)}
                placeholder="https://calendar.google.com/calendar/ical/..."
                className="min-w-0 flex-1 rounded-xl bg-[#F2F2F7] px-3 py-2 text-[13px] outline-none"
              />
              <button
                type="submit"
                disabled={syncingUrl || !icalUrlInput.trim()}
                className="shrink-0 rounded-xl bg-[#0F766E] px-3.5 py-2 text-[13px] font-semibold text-white disabled:opacity-40"
              >
                {syncingUrl ? '同期中' : '同期'}
              </button>
            </div>
          </form>

          <div className="space-y-2">
            <label
              htmlFor="ics-file-input"
              className="flex cursor-pointer flex-col items-center justify-center rounded-2xl bg-white px-4 py-5 text-center transition active:bg-[#F2F2F7]"
            >
              <Upload className="h-5 w-5 text-[#3B6EA5]" />
              <span className="mt-1.5 text-[14px] font-medium text-[#1C1C1E]">
                Googleカレンダー (.ics) を読み込む
              </span>
              <span className="mt-0.5 text-[12px] text-[#8E8E93]">
                エクスポートした .ics ファイルをそのまま取込
              </span>
              <input
                id="ics-file-input"
                name="icsFile"
                type="file"
                accept=".ics,text/calendar"
                onChange={handleIcsUpload}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              onClick={handleLoadSampleGoogle}
              className="w-full rounded-xl bg-white py-2.5 text-[13px] font-medium text-[#3B6EA5]"
            >
              Googleカレンダー同期を試す（サンプル予定を読込）
            </button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
