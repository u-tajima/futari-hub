import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Repeat, Trash2 } from 'lucide-react';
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
    const map = new Map<string, { owners: Set<OwnerType>; hasTask: boolean }>();
    for (const day of visibleDays) {
      const owners = new Set<OwnerType>();
      for (const ev of events) {
        if (doesEventOccurOnDate(ev, day)) owners.add(ev.owner_type);
      }
      const hasTask = tasksWithDue.some((t) => t.due_date === day);
      map.set(day, { owners, hasTask });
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

    if (editingId) updateEvent(editingId, payload);
    else addEvent(payload);
    setEditorOpen(false);
  };

  const ownerMeta = (owner: OwnerType) => {
    if (owner === 'me') return { label: currentUser.display_name, color: 'bg-[#0F766E]' };
    if (owner === 'partner') return { label: partner?.display_name ?? '相手', color: 'bg-[#D97757]' };
    return { label: 'ふたり', color: 'bg-[#3B6EA5]' };
  };

  const monthHeading =
    viewMode === 'month'
      ? `${cursorYear}年${cursorMonth + 1}月`
      : `${Number(selectedDate.slice(0, 4))}年${Number(selectedDate.slice(5, 7))}月`;

  return (
    <div className="pb-8">
      {/* Full-bleed iOS Calendar Surface */}
      <section className="border-b border-[#E5E5EA] bg-white px-3 pt-2 pb-3">
        <div className="mb-3 flex items-center justify-between px-1">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => shiftPeriod(-1)}
              aria-label="前の期間"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#3C3C43] active:bg-[#F2F2F7]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <h2 className="min-w-[88px] text-center text-[15px] font-semibold text-[#1C1C1E]">
              {monthHeading}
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

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg bg-[#F2F2F7] p-0.5 text-[12px] font-medium">
              <button
                type="button"
                onClick={() => setViewMode('month')}
                className={`rounded-md px-2.5 py-1 transition ${
                  viewMode === 'month' ? 'bg-white text-[#1C1C1E] shadow-2xs' : 'text-[#8E8E93]'
                }`}
              >
                月
              </button>
              <button
                type="button"
                onClick={() => setViewMode('week')}
                className={`rounded-md px-2.5 py-1 transition ${
                  viewMode === 'week' ? 'bg-white text-[#1C1C1E] shadow-2xs' : 'text-[#8E8E93]'
                }`}
              >
                週
              </button>
            </div>

            <button
              type="button"
              onClick={openNewEvent}
              aria-label="予定を追加"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0F766E] text-white active:scale-95"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Weekday labels */}
        <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-medium">
          {WEEKDAYS.map((w, i) => (
            <span
              key={w}
              className={i === 0 ? 'text-[#D9534F]' : i === 6 ? 'text-[#3B6EA5]' : 'text-[#8E8E93]'}
            >
              {w}
            </span>
          ))}
        </div>

        {/* Date cells */}
        <div className="grid grid-cols-7 gap-y-0.5">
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
                  {meta?.owners.has('me') && <span className="h-1 w-1 rounded-full bg-[#0F766E]" />}
                  {meta?.owners.has('partner') && (
                    <span className="h-1 w-1 rounded-full bg-[#D97757]" />
                  )}
                  {meta?.owners.has('both') && (
                    <span className="h-1 w-1 rounded-full bg-[#3B6EA5]" />
                  )}
                  {meta?.hasTask && <span className="h-1 w-1 rounded-full bg-[#C68B2C]" />}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Selected Day List */}
      <section className="px-4 pt-4">
        <div className="mb-2 flex items-center justify-between px-1">
          <h3 className="text-[13px] font-semibold text-[#8E8E93]">
            {formatJapaneseDate(selectedDate)}
          </h3>
          <button
            type="button"
            onClick={openNewEvent}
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
                const st = ownerMeta(ev.owner_type);
                return (
                  <div
                    key={ev.id}
                    onClick={() => openEditEvent(ev)}
                    className={`flex cursor-pointer items-start gap-3 px-4 py-3 transition active:bg-[#F2F2F7] ${
                      idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                    }`}
                  >
                    <span className={`mt-1 h-9 w-[3px] shrink-0 rounded-full ${st.color}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-medium text-[#1C1C1E]">{ev.title}</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-[#8E8E93]">
                        <span>{formatTimeRange(ev.start_at, ev.end_at, ev.is_all_day)}</span>
                        <span>· {st.label}</span>
                        {ev.recurrence_rule !== 'none' && (
                          <span className="inline-flex items-center gap-0.5">
                            <Repeat className="h-3 w-3" />
                            {RECURRENCE_LABEL[ev.recurrence_rule]}
                          </span>
                        )}
                      </div>
                      {ev.memo && (
                        <p className="mt-1 text-[12px] leading-relaxed text-[#636366]">
                          <LinkifiedText text={ev.memo} />
                        </p>
                      )}
                    </div>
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
              {editingId ? '保存' : '追加'}
            </button>
          </div>
        }
      >
        <form id="event-editor-form" onSubmit={handleSave} className="space-y-4">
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
        </form>
      </BottomSheet>
    </div>
  );
}
