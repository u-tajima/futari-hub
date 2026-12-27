import { useMemo, useState } from 'react';
import {
  CalendarSync,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Images,
  Lock,
  Pencil,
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
import type { CalendarEvent, EventRecurrence, OwnerType } from '../types/models';
import { BottomSheet } from './BottomSheet';
import { LinkifiedText } from './LinkifiedText';

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

const RECURRENCE_LABEL: Record<EventRecurrence, string> = {
  none: '繰り返しなし',
  weekly: '毎週',
  monthly: '毎月',
  yearly: '毎年',
};

function isHiddenGoogleEvent(ev: CalendarEvent): boolean {
  return ev.source === 'google' && !ev.is_details_revealed;
}

function getDisplayTitle(ev: CalendarEvent): string {
  return isHiddenGoogleEvent(ev) ? 'Googleの予定' : ev.title;
}

export function CalendarView({ onOpenAlbum }: { onOpenAlbum?: (albumId?: string) => void }) {
  const {
    currentUser,
    partner,
    events,
    tasks,
    albums,
    addEvent,
    updateEvent,
    deleteEvent,
    addAlbum,
    connectGoogleCalendar,
    syncGoogleCalendarApi,
    disconnectGoogleCalendar,
    importGoogleEvents,
    syncGoogleCalendarByUrl,
    revealGoogleEvent,
    hideGoogleEvent,
    revealAllGoogleEvents,
  } = useApp();

  const today = getTodayKey();
  const [icalUrlInput, setIcalUrlInput] = useState('');
  const [syncingUrl, setSyncingUrl] = useState(false);
  const [syncingApi, setSyncingApi] = useState(false);
  const [editingHiddenGoogle, setEditingHiddenGoogle] = useState(false);
  const [syncNewToGoogle, setSyncNewToGoogle] = useState(false);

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

  const tasksWithDue = useMemo(
    () => tasks.filter((t) => t.due_date && !t.is_completed),
    [tasks],
  );

  const myHiddenGoogleEvents = useMemo(
    () =>
      events
        .filter((e) => isHiddenGoogleEvent(e) && e.created_by === currentUser.id)
        .sort((a, b) => a.start_at.localeCompare(b.start_at)),
    [events, currentUser.id],
  );

  const weekScheduleMap = useMemo(() => {
    const map = new Map<string, { events: CalendarEvent[]; tasks: typeof tasksWithDue }>();
    for (const day of weekDays) {
      const dayEvents = events
        .filter((ev) => doesEventOccurOnDate(ev, day))
        .sort((a, b) => a.start_at.localeCompare(b.start_at));
      const dayTasks = tasksWithDue.filter((t) => t.due_date === day);
      map.set(day, { events: dayEvents, tasks: dayTasks });
    }
    return map;
  }, [weekDays, events, tasksWithDue]);

  const monthMetaMap = useMemo(() => {
    const map = new Map<string, { owners: Set<OwnerType>; hasTask: boolean; hasGoogle: boolean }>();
    for (const day of monthDays) {
      const owners = new Set<OwnerType>();
      let hasGoogle = false;
      for (const ev of events) {
        if (doesEventOccurOnDate(ev, day)) {
          if (isHiddenGoogleEvent(ev)) hasGoogle = true;
          else owners.add(ev.owner_type);
        }
      }
      const hasTask = tasksWithDue.some((t) => t.due_date === day);
      map.set(day, { owners, hasTask, hasGoogle });
    }
    return map;
  }, [monthDays, events, tasksWithDue]);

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

  const openNewEvent = (targetDate = selectedDate) => {
    setEditingEvent(null);
    setEditingHiddenGoogle(false);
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
    const isHidden = isHiddenGoogleEvent(ev);
    setEditingEvent(ev);
    setEditingHiddenGoogle(false);
    setTitle(isHidden ? (ev.google_raw_title || ev.title) : ev.title);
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
    setMemo(isHidden ? (ev.google_raw_memo ?? '') : (ev.memo ?? ''));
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
      if (isHiddenGoogleEvent(editingEvent)) {
        // 未反映のまま本人が Google 予定本体を編集（共有表示は「Googleの予定」を維持）
        updateEvent(editingEvent.id, {
          google_raw_title: title.trim(),
          google_raw_memo: memo.trim() || null,
          start_at: startIso,
          end_at: endIso,
          is_all_day: isAllDay,
        });
      } else {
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
        });
      }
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
              {myHiddenGoogleEvents.length > 0 && (
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#3B6EA5]" />
              )}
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

      {/* WEEK VIEW (Default: Event titles directly shown on each day row) */}
      {viewMode === 'week' && (
        <section className="divide-y divide-[#E5E5EA] border-b border-[#E5E5EA] bg-white">
          {weekDays.map((day, idx) => {
            const isToday = day === today;
            const dayNum = Number(day.slice(8, 10));
            const bundle = weekScheduleMap.get(day);
            const dayEvents = bundle?.events ?? [];
            const dayTasks = bundle?.tasks ?? [];

            return (
              <div key={day} className="flex min-h-[70px] items-stretch">
                {/* Left Date Column (tap to add event on this day) */}
                <button
                  type="button"
                  onClick={() => openNewEvent(day)}
                  className="flex w-[56px] shrink-0 flex-col items-center justify-start border-r border-[#F2F2F7] pt-3 pb-2 active:bg-[#F2F2F7]"
                >
                  <span
                    className={`text-[11px] font-medium ${
                      idx === 0
                        ? 'text-[#D9534F]'
                        : idx === 6
                          ? 'text-[#3B6EA5]'
                          : 'text-[#8E8E93]'
                    }`}
                  >
                    {WEEKDAYS[idx]}
                  </span>
                  <span
                    className={`mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-[15px] font-semibold tabular-nums ${
                      isToday ? 'bg-[#0F766E] text-white' : 'text-[#1C1C1E]'
                    }`}
                  >
                    {dayNum}
                  </span>
                </button>

                {/* Right Events Column (Headlines directly on calendar) */}
                <div className="min-w-0 flex-1 space-y-1.5 px-3 py-2.5">
                  {dayEvents.length === 0 && dayTasks.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => openNewEvent(day)}
                      className="flex h-full min-h-[44px] w-full items-center text-left text-[12px] text-[#C7C7CC]"
                    >
                      予定なし
                    </button>
                  ) : (
                    <>
                      {dayEvents.map((ev) => {
                        const hidden = isHiddenGoogleEvent(ev);
                        const st = ownerMeta(ev.owner_type);
                        return (
                          <div
                            key={ev.id}
                            className={`flex items-center gap-2 rounded-xl px-2.5 py-2 transition ${
                              hidden
                                ? 'border border-dashed border-[#D1D1D6] bg-[#F8F8FA]'
                                : 'bg-[#F2F2F7]/85'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => openEditEvent(ev)}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            >
                              {hidden ? (
                                <Lock className="h-3.5 w-3.5 shrink-0 text-[#8E8E93]" />
                              ) : (
                                <span
                                  className={`h-5 w-[3px] shrink-0 rounded-full ${st.color}`}
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <p
                                  className={`truncate text-[14px] font-medium ${
                                    hidden ? 'text-[#636366]' : 'text-[#1C1C1E]'
                                  }`}
                                >
                                  {getDisplayTitle(ev)}
                                </p>
                              </div>
                              <span className="shrink-0 text-[11px] tabular-nums text-[#8E8E93]">
                                {formatTimeRange(ev.start_at, ev.end_at, ev.is_all_day)}
                              </span>
                            </button>

                            {hidden && ev.created_by === currentUser.id && (
                              <button
                                type="button"
                                onClick={() => revealGoogleEvent(ev.id)}
                                className="shrink-0 rounded-lg bg-[#0F766E] px-2 py-1 text-[11px] font-semibold text-white active:scale-95"
                              >
                                反映
                              </button>
                            )}
                          </div>
                        );
                      })}

                      {dayTasks.map((task) => (
                        <div
                          key={task.id}
                          className="flex items-center gap-2 rounded-xl bg-[#FDF8EE] px-2.5 py-1.5"
                        >
                          <span className="h-4 w-[3px] shrink-0 rounded-full bg-[#C68B2C]" />
                          <p className="min-w-0 flex-1 truncate text-[13px] text-[#5C4818]">
                            {task.title}
                          </p>
                          <span className="shrink-0 text-[11px] text-[#9A7A2C]">期限</span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* MONTH VIEW (Optional switch) */}
      {viewMode === 'month' && (
        <>
          <section className="border-b border-[#E5E5EA] bg-white px-3 pt-2 pb-3">
            <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-medium">
              {WEEKDAYS.map((w, i) => (
                <span
                  key={w}
                  className={
                    i === 0 ? 'text-[#D9534F]' : i === 6 ? 'text-[#3B6EA5]' : 'text-[#8E8E93]'
                  }
                >
                  {w}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-0.5">
              {monthDays.map((day) => {
                const isSelected = day === selectedDate;
                const isToday = day === today;
                const isCurrentMonth = Number(day.slice(5, 7)) - 1 === cursorMonth;
                const meta = monthMetaMap.get(day);
                const dayNum = Number(day.slice(8, 10));

                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => setSelectedDate(day)}
                    className="flex flex-col items-center py-1"
                  >
                    <span
                      className={`flex h-8 w-8 items-center justify-center rounded-full text-[14px] tabular-nums transition ${
                        isSelected
                          ? 'bg-[#0F766E] font-semibold text-white'
                          : isToday
                            ? 'bg-[#0F766E]/12 font-semibold text-[#0F766E]'
                            : isCurrentMonth
                              ? 'text-[#1C1C1E]'
                              : 'text-[#C7C7CC]'
                      }`}
                    >
                      {dayNum}
                    </span>
                    <div className="mt-0.5 flex h-1.5 items-center gap-0.5">
                      {meta?.owners.has('me') && (
                        <span className="h-1 w-1 rounded-full bg-[#0F766E]" />
                      )}
                      {meta?.owners.has('partner') && (
                        <span className="h-1 w-1 rounded-full bg-[#D97757]" />
                      )}
                      {meta?.owners.has('both') && (
                        <span className="h-1 w-1 rounded-full bg-[#3B6EA5]" />
                      )}
                      {meta?.hasGoogle && <span className="h-1 w-1 rounded-full bg-[#8E8E93]" />}
                      {meta?.hasTask && <span className="h-1 w-1 rounded-full bg-[#C68B2C]" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="px-4 pt-4">
            <div className="mb-2 flex items-center justify-between px-1">
              <h3 className="text-[13px] font-semibold text-[#8E8E93]">
                {formatJapaneseDate(selectedDate)}
              </h3>
              <button
                type="button"
                onClick={() => openNewEvent(selectedDate)}
                className="text-[13px] font-medium text-[#0F766E]"
              >
                + 追加
              </button>
            </div>

            <div className="overflow-hidden rounded-2xl bg-white">
              {selectedDayEvents.length === 0 && selectedDayTasks.length === 0 ? (
                <p className="px-4 py-5 text-[14px] text-[#8E8E93]">予定はありません</p>
              ) : (
                <>
                  {selectedDayEvents.map((ev, idx) => {
                    const hidden = isHiddenGoogleEvent(ev);
                    const st = ownerMeta(ev.owner_type);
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
                            className={`mt-1 h-9 w-[3px] shrink-0 rounded-full ${
                              hidden ? 'bg-[#C7C7CC]' : st.color
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-[15px] font-medium text-[#1C1C1E]">
                              {getDisplayTitle(ev)}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-[#8E8E93]">
                              <span>{formatTimeRange(ev.start_at, ev.end_at, ev.is_all_day)}</span>
                              <span>· {hidden ? '詳細非表示' : st.label}</span>
                              {ev.recurrence_rule !== 'none' && (
                                <span className="inline-flex items-center gap-0.5">
                                  <Repeat className="h-3 w-3" />
                                  {RECURRENCE_LABEL[ev.recurrence_rule]}
                                </span>
                              )}
                            </div>
                            {!hidden && ev.memo && (
                              <p className="mt-1 text-[12px] text-[#636366]">
                                <LinkifiedText text={ev.memo} />
                              </p>
                            )}
                          </div>
                        </button>

                        {hidden && ev.created_by === currentUser.id && (
                          <button
                            type="button"
                            onClick={() => revealGoogleEvent(ev.id)}
                            className="shrink-0 rounded-lg bg-[#0F766E] px-2.5 py-1.5 text-[12px] font-semibold text-white"
                          >
                            反映
                          </button>
                        )}
                      </div>
                    );
                  })}

                  {selectedDayTasks.map((task, idx) => (
                    <div
                      key={task.id}
                      className={`flex items-start gap-3 px-4 py-3 ${
                        idx > 0 || selectedDayEvents.length > 0 ? 'border-t border-[#E5E5EA]' : ''
                      }`}
                    >
                      <span className="mt-1 h-9 w-[3px] shrink-0 rounded-full bg-[#C68B2C]" />
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] font-medium text-[#1C1C1E]">{task.title}</p>
                        <p className="mt-0.5 text-[12px] text-[#8E8E93]">
                          {task.list_type === 'routine' ? '家事の期限' : '手続きの期限'}
                        </p>
                      </div>
                    </div>
                  ))}
                </>
              )}
            </div>
          </section>
        </>
      )}

      {/* SHEET 1: Event Editor / Hidden Google Event Reveal */}
      <BottomSheet
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={
          editingEvent
            ? isHiddenGoogleEvent(editingEvent)
              ? 'Googleの予定（詳細非表示）'
              : '予定を編集'
            : '新しい予定'
        }
        footer={
          editingEvent && isHiddenGoogleEvent(editingEvent) && !editingHiddenGoogle ? (
            editingEvent.created_by === currentUser.id ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    deleteEvent(editingEvent.id);
                    setEditorOpen(false);
                  }}
                  aria-label="削除"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-[#D9534F]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingHiddenGoogle(true)}
                  className="flex h-11 items-center justify-center gap-1 rounded-xl bg-white px-3.5 text-[14px] font-semibold text-[#1C1C1E]"
                >
                  <Pencil className="h-4 w-4" />
                  編集
                </button>
                <button
                  type="button"
                  onClick={() => {
                    revealGoogleEvent(editingEvent.id);
                    setEditorOpen(false);
                  }}
                  className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0F766E] text-[14px] font-semibold text-white"
                >
                  <Eye className="h-4 w-4" />
                  詳細を反映
                </button>
              </div>
            ) : undefined
          ) : (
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
          )
        }
      >
        {editingEvent && isHiddenGoogleEvent(editingEvent) && !editingHiddenGoogle ? (
          <div className="space-y-4">
            <div className="rounded-2xl bg-white p-4">
              <p className="text-[12px] text-[#8E8E93]">
                {formatJapaneseDate(toDateKey(new Date(editingEvent.start_at)))} ·{' '}
                {formatTimeRange(
                  editingEvent.start_at,
                  editingEvent.end_at,
                  editingEvent.is_all_day,
                )}
              </p>
              <p className="mt-1 text-[16px] font-semibold text-[#1C1C1E]">Googleの予定</p>
              <p className="mt-2 text-[13px] leading-relaxed text-[#636366]">
                現在はプライバシー保護のため、タイトルとメモは非表示になっています。「反映する」を押すと Googleカレンダーの詳細内容が夫婦カレンダーに共有されます。
              </p>
            </div>

            {editingEvent.created_by === currentUser.id && editingEvent.google_raw_title && (
              <div className="rounded-2xl bg-white p-4">
                <p className="text-[11px] font-semibold text-[#8E8E93]">
                  反映される内容（あなたのみ確認中）
                </p>
                <p className="mt-1 text-[15px] font-semibold text-[#1C1C1E]">
                  {editingEvent.google_raw_title}
                </p>
                {editingEvent.google_raw_memo && (
                  <p className="mt-1 text-[13px] text-[#636366]">{editingEvent.google_raw_memo}</p>
                )}
              </div>
            )}
          </div>
        ) : (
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

            {editingEvent?.source === 'google' && editingEvent.is_details_revealed && (
              <button
                type="button"
                onClick={() => {
                  hideGoogleEvent(editingEvent.id);
                  setEditorOpen(false);
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-[13px] font-medium text-[#636366]"
              >
                <EyeOff className="h-4 w-4" />
                「Googleの予定」に戻して詳細を非表示にする
              </button>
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
        )}
      </BottomSheet>

      {/* SHEET 2: Google Calendar OAuth Bidirectional Sync & Selective Reveal */}
      <BottomSheet
        open={googleSheetOpen}
        onClose={() => setGoogleSheetOpen(false)}
        title="Googleカレンダー連携"
        subtitle="表示・編集・削除を双方向同期（反映するまで詳細非表示）"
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

          <section>
            <div className="mb-1.5 flex items-center justify-between px-1">
              <span className="text-[12px] font-semibold text-[#8E8E93]">
                未反映のGoogle予定 ({myHiddenGoogleEvents.length})
              </span>
              {myHiddenGoogleEvents.length > 0 && (
                <button
                  type="button"
                  onClick={() => revealAllGoogleEvents()}
                  className="text-[12px] font-medium text-[#0F766E]"
                >
                  すべて反映
                </button>
              )}
            </div>

            <div className="overflow-hidden rounded-2xl bg-white">
              {myHiddenGoogleEvents.length === 0 ? (
                <p className="px-4 py-4 text-[13px] text-[#8E8E93]">
                  未反映のGoogle予定はありません
                </p>
              ) : (
                myHiddenGoogleEvents.map((ev, idx) => (
                  <div
                    key={ev.id}
                    className={`flex items-center justify-between gap-3 px-4 py-3 ${
                      idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] text-[#8E8E93]">
                        {formatJapaneseDate(toDateKey(new Date(ev.start_at)))} ·{' '}
                        {formatTimeRange(ev.start_at, ev.end_at, ev.is_all_day)}
                      </p>
                      <p className="truncate text-[14px] font-medium text-[#1C1C1E]">
                        {ev.google_raw_title || 'Googleの予定'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => revealGoogleEvent(ev.id)}
                      className="shrink-0 rounded-lg bg-[#0F766E] px-3 py-1.5 text-[12px] font-semibold text-white"
                    >
                      反映
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </BottomSheet>
    </div>
  );
}
