import { useMemo, useState } from 'react';
import {
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { getTodayKey } from '../lib/date';
import { useApp } from '../store/AppContext';
import type { SubTask, TaskListType, TaskRecurrence } from '../types/models';
import { BottomSheet } from './BottomSheet';

const RECURRENCE_LABELS: Record<TaskRecurrence, string> = {
  none: '単発',
  daily: '毎日',
  weekly: '毎週',
  biweekly: '隔週',
  monthly: '毎月',
};

function shortDate(dateKey: string): string {
  const [, m, d] = dateKey.split('-').map(Number);
  return `${m}/${d}`;
}

export function TasksView() {
  const {
    users,
    currentUser,
    partner,
    tasks,
    addTask,
    toggleTaskComplete,
    reviveShoppingTask,
    toggleSubtask,
    deleteTask,
    sendPartnerNotification,
  } = useApp();

  const [activeTab, setActiveTab] = useState<TaskListType>('shopping');
  const [quickShopTitle, setQuickShopTitle] = useState('');
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  // Modal fields for Routine / Project
  const [title, setTitle] = useState('');
  const [assigneeId, setAssigneeId] = useState<string>('');
  const [dueDate, setDueDate] = useState(getTodayKey());
  const [recurrence, setRecurrence] = useState<TaskRecurrence>('weekly');
  const [url, setUrl] = useState('');
  const [memo, setMemo] = useState('');
  const [subtaskText, setSubtaskText] = useState('');

  const shoppingActive = useMemo(
    () => tasks.filter((t) => t.list_type === 'shopping' && !t.is_completed),
    [tasks],
  );
  const shoppingHistory = useMemo(
    () => tasks.filter((t) => t.list_type === 'shopping' && t.is_completed),
    [tasks],
  );
  const routines = useMemo(
    () =>
      tasks
        .filter((t) => t.list_type === 'routine')
        .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999')),
    [tasks],
  );
  const projects = useMemo(
    () =>
      tasks
        .filter((t) => t.list_type === 'project')
        .sort((a, b) => Number(a.is_completed) - Number(b.is_completed)),
    [tasks],
  );

  const findUserName = (id: string | null) => {
    if (!id) return '未定';
    return users.find((u) => u.id === id)?.display_name ?? 'メンバー';
  };

  const handleQuickAddShopping = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickShopTitle.trim()) return;
    addTask({ list_type: 'shopping', title: quickShopTitle.trim() });
    setQuickShopTitle('');
  };

  const openNewTaskSheet = () => {
    setTitle('');
    setAssigneeId('');
    setDueDate(getTodayKey());
    setRecurrence(activeTab === 'routine' ? 'weekly' : 'none');
    setUrl('');
    setMemo('');
    setSubtaskText('');
    setSheetOpen(true);
  };

  const handleCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const subtasks: SubTask[] =
      activeTab === 'project'
        ? subtaskText
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line, idx) => ({ id: `st-${Date.now()}-${idx}`, title: line, done: false }))
        : [];

    addTask({
      list_type: activeTab,
      title: title.trim(),
      assignee_id: assigneeId || null,
      due_date: dueDate || null,
      recurrence_rule: activeTab === 'routine' ? recurrence : 'none',
      subtasks,
      url: url.trim() || null,
      memo: memo.trim() || null,
    });
    setSheetOpen(false);
  };

  const handleNotifyShopping = () => {
    const names = shoppingActive.slice(0, 6).map((i) => i.title).join('、');
    const summary =
      shoppingActive.length > 0
        ? `買い物リストを更新しました（${names}${shoppingActive.length > 6 ? ' ほか' : ''}）`
        : '買い物リストはすべて完了しました';
    void sendPartnerNotification(summary);
  };

  return (
    <div className="space-y-4 px-4 pt-1 pb-8">
      {/* Standard iOS Segmented Control */}
      <div className="grid grid-cols-3 rounded-xl bg-black/6 p-0.5 text-[13px] font-medium">
        {(
          [
            { id: 'shopping', label: '買い物' },
            { id: 'routine', label: '家事' },
            { id: 'project', label: '手続き' },
          ] as const
        ).map(({ id, label }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`rounded-[9px] py-1.5 transition ${
              activeTab === id
                ? 'bg-white font-semibold text-[#1C1C1E] shadow-2xs'
                : 'text-[#8E8E93]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: SHOPPING (iOS Reminders native inline add) */}
      {activeTab === 'shopping' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between px-1">
            <span className="text-[13px] font-semibold text-[#8E8E93]">
              買うもの ({shoppingActive.length})
            </span>
            <button
              type="button"
              onClick={handleNotifyShopping}
              className="inline-flex items-center gap-1 text-[13px] font-medium text-[#0F766E] active:opacity-60"
            >
              <Bell className="h-3.5 w-3.5" />
              LINE通知
            </button>
          </div>

          <section className="overflow-hidden rounded-2xl bg-white">
            {shoppingActive.map((item, idx) => (
              <div
                key={item.id}
                className={`flex items-center gap-3 px-4 py-3 ${
                  idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleTaskComplete(item.id)}
                  aria-label={`${item.title}を完了にする`}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[#C7C7CC] text-transparent transition active:border-[#0F766E]"
                >
                  <Check className="h-3 w-3" />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] text-[#1C1C1E]">{item.title}</p>
                  {item.memo && <p className="text-[12px] text-[#8E8E93]">{item.memo}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => deleteTask(item.id)}
                  aria-label="削除"
                  className="p-1 text-[#C7C7CC] hover:text-[#D9534F]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}

            {/* Inline Quick-Add Row (Reminders Style) */}
            <form
              onSubmit={handleQuickAddShopping}
              className={`flex items-center gap-3 px-4 py-2.5 ${
                shoppingActive.length > 0 ? 'border-t border-[#E5E5EA]' : ''
              }`}
            >
              <Plus className="h-5 w-5 shrink-0 text-[#0F766E]" />
              <input
                id="quick-shopping-input"
                name="quickShoppingTitle"
                type="text"
                value={quickShopTitle}
                onChange={(e) => setQuickShopTitle(e.target.value)}
                placeholder="アイテムを追加..."
                className="min-w-0 flex-1 py-1 text-[15px] outline-none placeholder:text-[#AEAEB2]"
              />
              {quickShopTitle.trim() && (
                <button
                  type="submit"
                  className="text-[14px] font-semibold text-[#0F766E]"
                >
                  追加
                </button>
              )}
            </form>
          </section>

          {/* Collapsible History */}
          {shoppingHistory.length > 0 && (
            <section className="overflow-hidden rounded-2xl bg-white">
              <button
                type="button"
                onClick={() => setHistoryExpanded((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-3 text-[13px] font-medium text-[#8E8E93]"
              >
                <span>購入履歴 ({shoppingHistory.length})</span>
                {historyExpanded ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>

              {historyExpanded &&
                shoppingHistory.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => reviveShoppingTask(item.id)}
                    className="flex w-full items-center justify-between border-t border-[#E5E5EA] px-4 py-3 text-left transition active:bg-[#F2F2F7]"
                  >
                    <span className="text-[14px] text-[#8E8E93]">{item.title}</span>
                    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0F766E]">
                      <RotateCcw className="h-3.5 w-3.5" />
                      戻す
                    </span>
                  </button>
                ))}
            </section>
          )}
        </div>
      )}

      {/* TAB 2: ROUTINE CHORES */}
      {activeTab === 'routine' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <span className="text-[13px] font-semibold text-[#8E8E93]">ルーティン家事</span>
            <button
              type="button"
              onClick={openNewTaskSheet}
              className="text-[13px] font-medium text-[#0F766E]"
            >
              + 追加
            </button>
          </div>

          <section className="overflow-hidden rounded-2xl bg-white">
            {routines.length === 0 ? (
              <p className="px-4 py-5 text-[14px] text-[#8E8E93]">家事はありません</p>
            ) : (
              routines.map((task, idx) => {
                const lastDate = task.completed_at
                  ? new Date(task.completed_at).toLocaleDateString('ja-JP', {
                      month: 'numeric',
                      day: 'numeric',
                    })
                  : null;
                return (
                  <div
                    key={task.id}
                    className={`flex items-center justify-between gap-3 px-4 py-3.5 ${
                      idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-medium text-[#1C1C1E]">{task.title}</p>
                      <p className="mt-0.5 text-[12px] text-[#8E8E93]">
                        {RECURRENCE_LABELS[task.recurrence_rule]} · {findUserName(task.assignee_id)}
                        {task.due_date ? ` · 次回 ${shortDate(task.due_date)}` : ''}
                      </p>
                      {lastDate && (
                        <p className="mt-0.5 text-[11px] text-[#AEAEB2]">
                          前回: {findUserName(task.completed_by)} ({lastDate})
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleTaskComplete(task.id)}
                      className="shrink-0 rounded-full bg-[#F2F2F7] px-3 py-1.5 text-[12px] font-semibold text-[#0F766E] transition active:scale-95"
                    >
                      完了
                    </button>
                  </div>
                );
              })
            )}
          </section>
        </div>
      )}

      {/* TAB 3: PROJECTS / PROCEDURES */}
      {activeTab === 'project' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <span className="text-[13px] font-semibold text-[#8E8E93]">手続き・プロジェクト</span>
            <button
              type="button"
              onClick={openNewTaskSheet}
              className="text-[13px] font-medium text-[#0F766E]"
            >
              + 追加
            </button>
          </div>

          <div className="space-y-3">
            {projects.map((task) => {
              const doneSubs = task.subtasks.filter((s) => s.done).length;
              return (
                <section
                  key={task.id}
                  className={`overflow-hidden rounded-2xl bg-white px-4 py-3.5 transition ${
                    task.is_completed ? 'opacity-55' : ''
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleTaskComplete(task.id)}
                      aria-label={`${task.title}の完了切替`}
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] ${
                        task.is_completed
                          ? 'border-[#0F766E] bg-[#0F766E] text-white'
                          : 'border-[#C7C7CC] text-transparent'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p
                          className={`text-[15px] font-medium ${
                            task.is_completed ? 'line-through text-[#8E8E93]' : 'text-[#1C1C1E]'
                          }`}
                        >
                          {task.title}
                        </p>
                        {task.due_date && (
                          <span className="shrink-0 text-[12px] font-medium text-[#D97757] tabular-nums">
                            {shortDate(task.due_date)}
                          </span>
                        )}
                      </div>

                      <p className="mt-0.5 text-[12px] text-[#8E8E93]">
                        担当: {findUserName(task.assignee_id)}
                        {task.subtasks.length > 0
                          ? ` · ${doneSubs}/${task.subtasks.length} 完了`
                          : ''}
                      </p>

                      {task.memo && (
                        <p className="mt-1 text-[12px] text-[#636366]">{task.memo}</p>
                      )}

                      {task.url && (
                        <a
                          href={task.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-medium text-[#0F766E]"
                        >
                          <ExternalLink className="h-3 w-3" />
                          リンクを開く
                        </a>
                      )}

                      {task.subtasks.length > 0 && (
                        <div className="mt-3 space-y-2 border-t border-[#E5E5EA] pt-2.5">
                          {task.subtasks.map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() => toggleSubtask(task.id, st.id)}
                              className="flex w-full items-center gap-2.5 text-left text-[13px]"
                            >
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                  st.done
                                    ? 'border-[#0F766E] bg-[#0F766E] text-white'
                                    : 'border-[#C7C7CC] text-transparent'
                                }`}
                              >
                                <Check className="h-2.5 w-2.5" />
                              </span>
                              <span
                                className={
                                  st.done ? 'line-through text-[#8E8E93]' : 'text-[#3C3C43]'
                                }
                              >
                                {st.title}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => deleteTask(task.id)}
                      aria-label="タスクを削除"
                      className="p-0.5 text-[#C7C7CC] hover:text-[#D9534F]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* New Routine / Project Sheet */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={activeTab === 'routine' ? '家事を追加' : '手続きを追加'}
        footer={
          <button
            type="submit"
            form="task-create-form"
            className="h-11 w-full rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white"
          >
            追加
          </button>
        }
      >
        <form id="task-create-form" onSubmit={handleCreateTask} className="space-y-4">
          <div className="overflow-hidden rounded-2xl bg-white">
            <input
              id="task-title"
              name="taskTitle"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={activeTab === 'routine' ? '例: エアコンフィルター掃除' : '例: 住民票の手続き'}
              className="w-full px-4 py-3 text-[15px] outline-none"
              required
            />
            <div className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-2.5 text-[14px]">
              <label htmlFor="task-assignee" className="text-[#8E8E93]">
                担当
              </label>
              <select
                id="task-assignee"
                name="taskAssignee"
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[14px] outline-none"
              >
                <option value="">未定</option>
                <option value={currentUser.id}>{currentUser.display_name}</option>
                {partner && <option value={partner.id}>{partner.display_name}</option>}
              </select>
            </div>
            <div className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-2.5 text-[14px]">
              <label htmlFor="task-due" className="text-[#8E8E93]">
                期限日
              </label>
              <input
                id="task-due"
                name="taskDue"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[14px] outline-none"
              />
            </div>
            {activeTab === 'routine' && (
              <div className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-2.5 text-[14px]">
                <label htmlFor="task-rec" className="text-[#8E8E93]">
                  繰り返し
                </label>
                <select
                  id="task-rec"
                  name="taskRecurrence"
                  value={recurrence}
                  onChange={(e) => setRecurrence(e.target.value as TaskRecurrence)}
                  className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[14px] outline-none"
                >
                  <option value="daily">毎日</option>
                  <option value="weekly">毎週</option>
                  <option value="biweekly">隔週</option>
                  <option value="monthly">毎月</option>
                </select>
              </div>
            )}
          </div>

          {activeTab === 'project' && (
            <div className="overflow-hidden rounded-2xl bg-white">
              <textarea
                id="task-sub"
                name="taskSubtasks"
                rows={3}
                value={subtaskText}
                onChange={(e) => setSubtaskText(e.target.value)}
                placeholder={'サブタスク（1行につき1つ）'}
                className="w-full px-4 py-3 text-[14px] outline-none"
              />
              <input
                id="task-url"
                name="taskUrl"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="関連URL（https://...）"
                className="w-full border-t border-[#E5E5EA] px-4 py-3 text-[14px] outline-none"
              />
            </div>
          )}

          <div className="overflow-hidden rounded-2xl bg-white">
            <input
              id="task-memo"
              name="taskMemo"
              type="text"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="メモ（任意）"
              className="w-full px-4 py-3 text-[14px] outline-none"
            />
          </div>
        </form>
      </BottomSheet>
    </div>
  );
}
