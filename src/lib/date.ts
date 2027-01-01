import type { CalendarEvent } from '../types/models';

export function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayKey(): string {
  return toDateKey(new Date());
}

export function addDays(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return toDateKey(dt);
}

export function diffDays(dateKeyA: string, dateKeyB: string): number {
  const [ya, ma, da] = dateKeyA.split('-').map(Number);
  const [yb, mb, db] = dateKeyB.split('-').map(Number);
  const a = Date.UTC(ya, ma - 1, da);
  const b = Date.UTC(yb, mb - 1, db);
  return Math.round((a - b) / 86_400_000);
}

export function formatJapaneseDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  return `${m}月${d}日 (${weekdays[dt.getDay()]})`;
}

export function formatTimeRange(startIso: string, endIso?: string | null, isAllDay?: boolean): string {
  if (isAllDay) return '終日';
  const start = new Date(startIso);
  const startStr = `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`;
  if (!endIso) return startStr;
  const end = new Date(endIso);
  const endStr = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
  return `${startStr} - ${endStr}`;
}

export function getMonthGrid(year: number, monthIndex: number): string[] {
  const firstDay = new Date(year, monthIndex, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Monday = 0, Sunday = 6
  const gridStart = new Date(year, monthIndex, 1 - startOffset);
  const days: string[] = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    days.push(toDateKey(dt));
  }
  return days;
}

export function getWeekGrid(anchorDateKey: string): string[] {
  const [y, m, d] = anchorDateKey.split('-').map(Number);
  const anchor = new Date(y, m - 1, d);
  const startOffset = (anchor.getDay() + 6) % 7; // Monday = 0, Sunday = 6
  const days: string[] = [];
  for (let i = 0; i < 7; i++) {
    const dt = new Date(y, m - 1, d - startOffset + i);
    days.push(toDateKey(dt));
  }
  return days;
}

/**
 * 予定が指定日(YYYY-MM-DD)に該当するか（繰り返し設定含む）を判定する
 */
export function doesEventOccurOnDate(event: CalendarEvent, targetDateKey: string): boolean {
  const start = new Date(event.start_at);
  const startKey = toDateKey(start);

  if (targetDateKey < startKey) return false;
  if (targetDateKey === startKey) return true;

  const [ty, tm, td] = targetDateKey.split('-').map(Number);
  const targetDate = new Date(ty, tm - 1, td);

  switch (event.recurrence_rule) {
    case 'weekly':
      return start.getDay() === targetDate.getDay();
    case 'monthly':
      return start.getDate() === targetDate.getDate();
    case 'yearly':
      return start.getMonth() === targetDate.getMonth() && start.getDate() === targetDate.getDate();
    case 'none':
    default:
      return false;
  }
}

export function formatCurrency(amount: number): string {
  return `¥${Math.round(amount).toLocaleString('ja-JP')}`;
}
