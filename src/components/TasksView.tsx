import { useMemo, useState } from 'react';
import {
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Plus,
  Repeat,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { openExternalLink } from '../lib/liff';
import { useApp } from '../store/AppContext';
import type { SubTask, TaskItem, TaskRecurrence } from '../types/models';
import { BottomSheet } from './BottomSheet';

const RECURRENCE_LABELS: Record<TaskRecurrence, string> = {
  none: 'なし',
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
    updateTask,
    toggleTaskComplete,
    reviveShoppingTask,
    toggleSubtask,
    deleteTask,
    sendPartnerNotification,
  } = useApp();

  const [quickShopTitle, setQuickShopTitle] = useState('');
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [expandedSubtaskIds, setExpandedSubtaskIds] = useState<Record<string, boolean>>({});

  // Unified Task Sheet (create or edit)
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [assigneeId, setAssigneeId] = useState<string>('');
  const [dueDate, setDueDate] = useState('');
  const [recurrence, setRecurrence] = useState<TaskRecurrence>('none');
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

  // Unified non-shopping tasks (both one-off and recurring)
  const unifiedTasks = useMemo(
    () =>
      tasks
        .filter((t) => t.list_type !== 'shopping')
        .sort((a, b) => {
          if (a.is_completed !== b.is_completed) return Number(a.is_completed) - Number(b.is_completed);
          return (a.due_date ?? '9999-99-99').localeCompare(b.due_date ?? '9999-99-99');
        }),
    [tasks],
  );

  const findUserName = (id: string | null) => {
    if (!id) return null;
    return users.find((u) => u.id === id)?.display_name ?? 'メンバー';
  };

  const handleQuickAddShopping = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickShopTitle.trim()) return;
    addTask({ list_type: 'shopping', title: quickShopTitle.trim() });
    setQuickShopTitle('');
  };

  const toggleSubtasksExpanded = (taskId: string) => {
    setExpandedSubtaskIds((prev) => ({ ...prev, [taskId]: !prev[taskId] }));
  };

  const openCreateSheet = () => {
    setEditingTaskId(null);
    setTitle('');
    setDetailsOpen(false);
    setAssigneeId('');
    setDueDate('');
    setRecurrence('none');
    setUrl('');
    setMemo('');
    setSubtaskText('');
    setSheetOpen(true);
  };

  const openEditSheet = (task: TaskItem) => {
    setEditingTaskId(task.id);
    setTitle(task.title);
    setAssigneeId(task.assignee_id ?? '');
    setDueDate(task.due_date ?? '');
    setRecurrence(task.recurrence_rule ?? 'none');
    setUrl(task.url ?? '');
    setMemo(task.memo ?? '');
    setSubtaskText(task.subtasks.map((s) => s.title).join('\n'));
    const hasAnyDetail = Boolean(
      task.assignee_id ||
        task.due_date ||
        (task.recurrence_rule && task.recurrence_rule !== 'none') ||
        task.subtasks.length > 0 ||
        task.url ||
        task.memo,
    );
    setDetailsOpen(hasAnyDetail);
    setSheetOpen(true);
  };

  const handleSubmitTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    const existing = editingTaskId ? tasks.find((t) => t.id === editingTaskId) : null;
    const existingByTitle = new Map((existing?.subtasks ?? []).map((s) => [s.title, s]));

    const subtasks: SubTask[] = subtaskText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, idx) => {
        const prev = existingByTitle.get(line);
        return prev ? { ...prev, title: line } : { id: `st-${Date.now()}-${idx}`, title: line, done: false };
      });

    const listType = recurrence !== 'none' ? 'routine' : 'project';

    if (editingTaskId) {
      updateTask(editingTaskId, {
        list_type: listType,
        title: title.trim(),
        assignee_id: assigneeId || null,
        due_date: dueDate || null,
        recurrence_rule: recurrence,
        subtasks,
        url: url.trim() || null,
        memo: memo.trim() || null,
      });
    } else {
      addTask({
        list_type: listType,
        title: title.trim(),
        assignee_id: assigneeId || null,
        due_date: dueDate || null,
        recurrence_rule: recurrence,
        subtasks,
        url: url.trim() || null,
        memo: memo.trim() || null,
      });
    }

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

  const detailSummaryParts: string[] = [];
  if (recurrence !== 'none') detailSummaryParts.push(RECURRENCE_LABELS[recurrence]);
  if (dueDate) detailSummaryParts.push(shortDate(dueDate));
  if (assigneeId) {
    const name = findUserName(assigneeId);
    if (name) detailSummaryParts.push(name);
  }
  const subtaskLinesCount = subtaskText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean).length;
  if (subtaskLinesCount > 0) detailSummaryParts.push(`サブ${subtaskLinesCount}`);

  return (
    <div className="space-y-6 px-4 pt-1 pb-8">
      {/* SECTION 1: Shopping */}
      <section className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[13px] font-semibold text-[#8E8E93]">
            買い物 ({shoppingActive.length})
          </h2>
          <button
            type="button"
            onClick={handleNotifyShopping}
            className="inline-flex items-center gap-1 text-[13px] font-medium text-[#0F766E] active:opacity-60"
          >
            <Bell className="h-3.5 w-3.5" />
            通知
          </button>
        </div>

        <div className="overflow-hidden rounded-2xl bg-white">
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

          {/* Inline Add Row */}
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
              placeholder="買うものを追加..."
              className="min-w-0 flex-1 py-1 text-[15px] outline-none placeholder:text-[#AEAEB2]"
            />
            {quickShopTitle.trim() && (
              <button type="submit" className="text-[14px] font-semibold text-[#0F766E]">
                追加
              </button>
            )}
          </form>

          {/* Collapsible Shopping History */}
          {shoppingHistory.length > 0 && (
            <div className="border-t border-[#E5E5EA]">
              <button
                type="button"
                onClick={() => setHistoryExpanded((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-[12px] font-medium text-[#8E8E93]"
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
                    className="flex w-full items-center justify-between border-t border-[#F2F2F7] px-4 py-2.5 text-left transition active:bg-[#F2F2F7]"
                  >
                    <span className="text-[14px] text-[#8E8E93]">{item.title}</span>
                    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0F766E]">
                      <RotateCcw className="h-3.5 w-3.5" />
                      戻す
                    </span>
                  </button>
                ))}
            </div>
          )}
        </div>
      </section>

      {/* SECTION 2: Unified Tasks (one-off + recurring) */}
      <section className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[13px] font-semibold text-[#8E8E93]">
            タスク ({unifiedTasks.filter((t) => !t.is_completed).length})
          </h2>
          <button
            type="button"
            onClick={openCreateSheet}
            className="text-[13px] font-medium text-[#0F766E]"
          >
            + 追加
          </button>
        </div>

        <div className="overflow-hidden rounded-2xl bg-white">
          {unifiedTasks.length === 0 ? (
            <p className="px-4 py-4 text-[14px] text-[#8E8E93]">タスクはありません</p>
          ) : (
            unifiedTasks.map((task, idx) => {
              const isRecurring = task.recurrence_rule && task.recurrence_rule !== 'none';
              const assigneeName = findUserName(task.assignee_id);
              const doneSubs = task.subtasks.filter((s) => s.done).length;
              const isSubsExpanded = Boolean(expandedSubtaskIds[task.id]);
              const metaParts: string[] = [];
              if (assigneeName) metaParts.push(assigneeName);
              if (isRecurring && task.completed_at) {
                const lastDate = new Date(task.completed_at).toLocaleDateString('ja-JP', {
                  month: 'numeric',
                  day: 'numeric',
                });
                metaParts.push(`前回 ${findUserName(task.completed_by) ?? ''} ${lastDate}`.trim());
              }

              return (
                <div
                  key={task.id}
                  className={`px-4 py-3 transition ${
                    idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                  } ${task.is_completed ? 'opacity-50' : ''}`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleTaskComplete(task.id)}
                      aria-label={`${task.title}を完了にする`}
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] transition ${
                        task.is_completed
                          ? 'border-[#0F766E] bg-[#0F766E] text-white'
                          : 'border-[#C7C7CC] text-transparent active:border-[#0F766E]'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                    </button>

                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => openEditSheet(task)}
                        className="flex w-full items-start justify-between gap-2 text-left"
                      >
                        <span
                          className={`text-[15px] font-medium ${
                            task.is_completed ? 'line-through text-[#8E8E93]' : 'text-[#1C1C1E]'
                          }`}
                        >
                          {task.title}
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5 pt-0.5">
                          {isRecurring && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-[#F2F2F7] px-1.5 py-0.5 text-[10px] font-medium text-[#636366]">
                              <Repeat className="h-2.5 w-2.5" />
                              {RECURRENCE_LABELS[task.recurrence_rule]}
                            </span>
                          )}
                          {task.due_date && (
                            <span className="text-[12px] font-medium text-[#D97757] tabular-nums">
                              {shortDate(task.due_date)}
                            </span>
                          )}
                        </span>
                      </button>

                      {(metaParts.length > 0 || task.subtasks.length > 0 || task.url) && (
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[#8E8E93]">
                          {metaParts.length > 0 && <span>{metaParts.join(' · ')}</span>}

                          {task.subtasks.length > 0 && (
                            <button
                              type="button"
                              onClick={() => toggleSubtasksExpanded(task.id)}
                              className="inline-flex items-center gap-0.5 rounded-md bg-[#F2F2F7] px-1.5 py-0.5 text-[11px] font-medium text-[#636366] active:bg-[#E5E5EA]"
                            >
                              <span>
                                サブ {doneSubs}/{task.subtasks.length}
                              </span>
                              {isSubsExpanded ? (
                                <ChevronDown className="h-3 w-3" />
                              ) : (
                                <ChevronRight className="h-3 w-3" />
                              )}
                            </button>
                          )}

                          {task.url && (
                            <a
                              href={task.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => {
                                e.preventDefault();
                                openExternalLink(task.url!);
                              }}
                              className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#0F766E]"
                            >
                              <ExternalLink className="h-3 w-3" />
                              リンク
                            </a>
                          )}
                        </div>
                      )}

                      {task.subtasks.length > 0 && isSubsExpanded && (
                        <div className="mt-2 space-y-1.5 border-t border-[#F2F2F7] pt-2">
                          {task.subtasks.map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() => toggleSubtask(task.id, st.id)}
                              className="flex w-full items-center gap-2 text-left text-[13px]"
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
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Unified Create / Edit Task Sheet (minimal by default, collapsible 詳細設定) */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editingTaskId ? 'タスクを編集' : 'タスクを追加'}
        footer={
          <button
            type="submit"
            form="task-upsert-form"
            className="h-11 w-full rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white"
          >
            {editingTaskId ? '保存' : '追加'}
          </button>
        }
      >
        <form id="task-upsert-form" onSubmit={handleSubmitTask} className="space-y-3">
          <div className="overflow-hidden rounded-2xl bg-white">
            <input
              id="task-title"
              name="taskTitle"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="やることを入力..."
              className="w-full px-4 py-3 text-[15px] outline-none"
              required
            />
          </div>

          <button
            type="button"
            onClick={() => setDetailsOpen((v) => !v)}
            aria-expanded={detailsOpen}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[12px] font-medium text-[#636366] ring-1 ring-black/6 transition active:scale-95"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#8E8E93]" />
            <span>詳細設定</span>
            {detailSummaryParts.length > 0 && !detailsOpen && (
              <span className="text-[11px] text-[#0F766E]">({detailSummaryParts.join('・')})</span>
            )}
            <ChevronDown
              className={`h-3.5 w-3.5 text-[#8E8E93] transition-transform ${
                detailsOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {detailsOpen && (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-2xl bg-white">
                <div className="flex items-center justify-between px-4 py-2.5 text-[14px]">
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
                    <option value="none">なし</option>
                    <option value="daily">毎日</option>
                    <option value="weekly">毎週</option>
                    <option value="biweekly">隔週</option>
                    <option value="monthly">毎月</option>
                  </select>
                </div>

                <div className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-2.5 text-[14px]">
                  <label htmlFor="task-due" className="text-[#8E8E93]">
                    期限日
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="task-due"
                      name="taskDue"
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[14px] outline-none"
                    />
                    {dueDate && (
                      <button
                        type="button"
                        onClick={() => setDueDate('')}
                        className="text-[11px] text-[#8E8E93]"
                      >
                        クリア
                      </button>
                    )}
                  </div>
                </div>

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
              </div>

              <div className="overflow-hidden rounded-2xl bg-white">
                <textarea
                  id="task-sub"
                  name="taskSubtasks"
                  rows={3}
                  value={subtaskText}
                  onChange={(e) => setSubtaskText(e.target.value)}
                  placeholder="サブタスク（1行につき1つ）"
                  className="w-full px-4 py-3 text-[14px] outline-none"
                />
                <input
                  id="task-url"
                  name="taskUrl"
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="関連URL（任意）"
                  className="w-full border-t border-[#E5E5EA] px-4 py-3 text-[14px] outline-none"
                />
                <input
                  id="task-memo"
                  name="taskMemo"
                  type="text"
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  placeholder="メモ（任意）"
                  className="w-full border-t border-[#E5E5EA] px-4 py-3 text-[14px] outline-none"
                />
              </div>
            </div>
          )}
        </form>
      </BottomSheet>
    </div>
  );
}
