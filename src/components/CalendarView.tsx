import { useMemo, useState } from 'react';
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Plus,
  Repeat,
  Trash2,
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

export function CalendarView() {
  const { currentUser, partner, events, tasks, addEvent, updateEvent, deleteEvent } = useApp();
  const today = getTodayKey();

  const [viewMode, setViewMode] = useState<'month' | 'week'>('month');
  const [selectedDate, setSelectedDate] = useState(today);
  const [cursorYear, setCursorYear] = useState(() => Number(today.slice(0, 4)));
  const [cursorMonth, setCursorMonth] = useState(() => Number(today.slice(5, 7)) - 1);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [ownerType, setOwnerType] = useState<OwnerType>('both');
  const [dateStr, setDateStr] = useState(today);
  const [isAllDay, setIsAllDay] = useState(false);
  const [startTime, setStartTime] = useState('19:00');
  const [endTime, setEndTime] = useState('20:00');
  const [recurrence, setRecurrence] = useState<EventRecurrence>('none');
  const [memo, setMemo] = useState('');

  const visibleDays = useMemo(() => {
    if (viewMode === 'week') return getWeekGrid(selectedDate);
    return getMonthGrid(cursorYear, cursorMonth);
  }, [viewMode, selectedDate, cursorYear, cursorMonth]);

  const tasksWithDue = useMemo(
    () => tasks.filter((t) => t.due_date && !t.is_completed),
    [tasks],
  );

  const dayMetaMap = useMemo(() => {
    const map = new Map<
      string,
      { owners: Set<OwnerType>; hasTask: boolean; eventCount: number }
    >();

    for (const day of visibleDays) {
      const owners = new Set<OwnerType>();
      let eventCount = 0;
      for (const ev of events) {
        if (doesEventOccurOnDate(ev, day)) {
          owners.add(ev.owner_type);
          eventCount += 1;
        }
      }
      const hasTask = tasksWithDue.some((t) => t.due_date === day);
      map.set(day, { owners, hasTask, eventCount });
    }
    return map;
  }, [visibleDays, events, tasksWithDue]);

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

  const openNewEvent = () => {
    setEditingId(null);
    setTitle('');
    setOwnerType('both');
    setDateStr(selectedDate);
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
    setEditingId(ev.id);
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

    const payload = {
      title: title.trim(),
      owner_type: ownerType,
      start_at: startIso,
      end_at: endIso,
      is_all_day: isAllDay,
      recurrence_rule: recurrence,
      memo: memo.trim() || null,
    };

    if (editingId) {
      updateEvent(editingId, payload);
    } else {
      addEvent(payload);
    }
    setEditorOpen(false);
  };

  const ownerStyle = (owner: OwnerType) => {
    if (owner === 'me') {
      return {
        label: currentUser.display_name,
        bar: 'bg-[#2E6F5E]',
        pill: 'bg-[#E9F3EF] text-[#1F4D3F]',
      };
    }
    if (owner === 'partner') {
      return {
        label: partner?.display_name ?? '相手',
        bar: 'bg-[#C96A42]',
        pill: 'bg-[#FCEEE7] text-[#A24B28]',
      };
    }
    return {
      label: 'ふたり',
      bar: 'bg-[#3D527A]',
      pill: 'bg-[#EAEFF7] text-[#2F4164]',
    };
  };

  const monthHeading =
    viewMode === 'month'
      ? `${cursorYear}年 ${cursorMonth + 1}月`
      : `${Number(selectedDate.slice(0, 4))}年 ${Number(selectedDate.slice(5, 7))}月`;

  return (
    <div className="space-y-4 px-4 pt-3 pb-6">
      {/* Top Bar: Month Nav + Month/Week Switch */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => shiftPeriod(-1)}
            aria-label="前の期間"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-stone-600 ring-1 ring-stone-200/80 active:scale-95"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <h2 className="min-w-[104px] text-center text-base font-bold text-stone-900">
            {monthHeading}
          </h2>
          <button
            type="button"
            onClick={() => shiftPeriod(1)}
            aria-label="次の期間"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-stone-600 ring-1 ring-stone-200/80 active:scale-95"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="inline-flex rounded-full bg-stone-200/75 p-0.5 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setViewMode('month')}
            className={`rounded-full px-3 py-1 transition ${
              viewMode === 'month' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500'
            }`}
          >
            月
          </button>
          <button
            type="button"
            onClick={() => setViewMode('week')}
            className={`rounded-full px-3 py-1 transition ${
              viewMode === 'week' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500'
            }`}
          >
            週
          </button>
        </div>
      </div>

      {/* Calendar Grid Card */}
      <section className="rounded-3xl border border-stone-200/80 bg-white p-3 shadow-2xs">
        <div className="mb-1.5 grid grid-cols-7 text-center text-[11px] font-semibold">
          {WEEKDAYS.map((w, i) => (
            <span
              key={w}
              className={i === 0 ? 'text-rose-500' : i === 6 ? 'text-sky-600' : 'text-stone-400'}
            >
              {w}
            </span>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-y-1">
          {visibleDays.map((day) => {
            const isSelected = day === selectedDate;
            const isToday = day === today;
            const isCurrentMonth =
              viewMode === 'week' || Number(day.slice(5, 7)) - 1 === cursorMonth;
            const meta = dayMetaMap.get(day);
            const dayNum = Number(day.slice(8, 10));

            return (
              <button
                key={day}
                type="button"
                onClick={() => setSelectedDate(day)}
                className={`flex flex-col items-center justify-center rounded-2xl py-1.5 transition ${
                  isSelected
                    ? 'bg-[#1F4D3F] text-white'
                    : isToday
                      ? 'bg-emerald-50 text-emerald-900 ring-1 ring-emerald-700/30'
                      : 'hover:bg-stone-100'
                }`}
              >
                <span
                  className={`text-xs font-semibold tabular-nums ${
                    isSelected
                      ? 'text-white'
                      : isCurrentMonth
                        ? 'text-stone-800'
                        : 'text-stone-300'
                  }`}
                >
                  {dayNum}
                </span>

                <div className="mt-1 flex h-1.5 items-center gap-0.5">
                  {meta?.owners.has('me') && (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isSelected ? 'bg-emerald-200' : 'bg-[#2E6F5E]'
                      }`}
                    />
                  )}
                  {meta?.owners.has('partner') && (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isSelected ? 'bg-orange-200' : 'bg-[#C96A42]'
                      }`}
                    />
                  )}
                  {meta?.owners.has('both') && (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isSelected ? 'bg-sky-200' : 'bg-[#3D527A]'
                      }`}
                    />
                  )}
                  {meta?.hasTask && (
                    <span
                      className={`h-1.5 w-1.5 rotate-45 ${
                        isSelected ? 'bg-amber-200' : 'bg-amber-500'
                      }`}
                    />
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Compact Legend */}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-3 border-t border-stone-100 pt-2.5 text-[11px] text-stone-500">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#2E6F5E]" />
            {currentUser.display_name}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#C96A42]" />
            {partner?.display_name ?? '相手'}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#3D527A]" />
            ふたり
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rotate-45 bg-amber-500" />
            期限タスク
          </span>
        </div>
      </section>

      {/* Selected Day Agenda */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between px-0.5">
          <h3 className="text-sm font-bold text-stone-900">{formatJapaneseDate(selectedDate)}</h3>
          <button
            type="button"
            onClick={openNewEvent}
            className="inline-flex items-center gap-1 rounded-full bg-[#1F4D3F] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition active:scale-95"
          >
            <Plus className="h-3.5 w-3.5" />
            予定を追加
          </button>
        </div>

        {selectedDayEvents.length === 0 && selectedDayTasks.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-stone-300/80 bg-white/70 py-8 text-center text-xs text-stone-400">
            この日の予定・期限タスクはありません
          </div>
        ) : (
          <div className="space-y-2">
            {selectedDayEvents.map((ev) => {
              const st = ownerStyle(ev.owner_type);
              return (
                <div
                  key={ev.id}
                  onClick={() => openEditEvent(ev)}
                  className="flex cursor-pointer items-start gap-3 rounded-2xl border border-stone-200/80 bg-white p-3.5 shadow-2xs transition active:scale-[0.99]"
                >
                  <span className={`mt-0.5 h-10 w-1 shrink-0 rounded-full ${st.bar}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${st.pill}`}>
                        {st.label}
                      </span>
                      <span className="text-[11px] font-medium text-stone-500">
                        {formatTimeRange(ev.start_at, ev.end_at, ev.is_all_day)}
                      </span>
                      {ev.recurrence_rule !== 'none' && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] text-stone-400">
                          <Repeat className="h-3 w-3" />
                          {RECURRENCE_LABEL[ev.recurrence_rule]}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm font-bold text-stone-900">{ev.title}</p>
                    {ev.memo && (
                      <p className="mt-1 text-xs leading-relaxed text-stone-500">
                        <LinkifiedText text={ev.memo} />
                      </p>
                    )}
                  </div>
                </div>
              );
            })}

            {selectedDayTasks.map((task) => (
              <div
                key={task.id}
                className="flex items-center gap-3 rounded-2xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-3"
              >
                <CheckSquare className="h-4 w-4 shrink-0 text-amber-700" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-stone-900">{task.title}</p>
                  <p className="text-[11px] text-amber-800/80">
                    {task.list_type === 'routine' ? 'ルーティン家事（期限）' : '手続き・プロジェクト（期限）'}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Event Editor Sheet */}
      <BottomSheet
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingId ? '予定を編集' : '新しい予定'}
        footer={
          <div className="flex items-center gap-2">
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  deleteEvent(editingId);
                  setEditorOpen(false);
                }}
                aria-label="予定を削除"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-600"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="submit"
              form="event-editor-form"
              className="h-11 flex-1 rounded-xl bg-[#1F4D3F] text-sm font-bold text-white"
            >
              {editingId ? '変更を保存' : '予定を追加'}
            </button>
          </div>
        }
      >
        <form id="event-editor-form" onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="ev-title" className="block text-xs font-semibold text-stone-600">
              タイトル
            </label>
            <input
              id="ev-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例: 皮膚科予約、ディナー"
              className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
              required
            />
          </div>

          <div>
            <span className="block text-xs font-semibold text-stone-600">所有者</span>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'me', label: currentUser.display_name, active: 'bg-[#2E6F5E] text-white' },
                  {
                    id: 'partner',
                    label: partner?.display_name ?? '相手',
                    active: 'bg-[#C96A42] text-white',
                  },
                  { id: 'both', label: 'ふたり', active: 'bg-[#3D527A] text-white' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOwnerType(opt.id)}
                  className={`rounded-xl py-2 text-xs font-bold transition ${
                    ownerType === opt.id
                      ? opt.active
                      : 'border border-stone-200 bg-white text-stone-600'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ev-date" className="block text-xs font-semibold text-stone-600">
                日付
              </label>
              <input
                id="ev-date"
                type="date"
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#1F4D3F]"
                required
              />
            </div>

            <div className="flex flex-col justify-end">
              <label className="flex h-[38px] cursor-pointer items-center justify-between rounded-xl border border-stone-200 bg-white px-3 text-xs font-semibold text-stone-700">
                <span>終日</span>
                <input
                  type="checkbox"
                  checked={isAllDay}
                  onChange={(e) => setIsAllDay(e.target.checked)}
                  className="h-4 w-4 accent-[#1F4D3F]"
                />
              </label>
            </div>
          </div>

          {!isAllDay && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ev-start" className="block text-xs font-semibold text-stone-600">
                  開始時刻
                </label>
                <input
                  id="ev-start"
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#1F4D3F]"
                />
              </div>
              <div>
                <label htmlFor="ev-end" className="block text-xs font-semibold text-stone-600">
                  終了時刻
                </label>
                <input
                  id="ev-end"
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#1F4D3F]"
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="ev-rec" className="block text-xs font-semibold text-stone-600">
              繰り返し
            </label>
            <select
              id="ev-rec"
              value={recurrence}
              onChange={(e) => setRecurrence(e.target.value as EventRecurrence)}
              className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
            >
              <option value="none">繰り返しなし</option>
              <option value="weekly">毎週</option>
              <option value="monthly">毎月</option>
              <option value="yearly">毎年</option>
            </select>
          </div>

          <div>
            <label htmlFor="ev-memo" className="block text-xs font-semibold text-stone-600">
              メモ（URLは自動でリンク化されます）
            </label>
            <textarea
              id="ev-memo"
              rows={3}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="場所や予約URLなど"
              className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
            />
          </div>
        </form>
      </BottomSheet>
    </div>
  );
}
