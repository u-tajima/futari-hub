import { useMemo, useState } from 'react';
import {
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  Plus,
  Repeat,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useApp } from '../store/AppContext';
import type { TaskCompletion, TaskItem, TaskRecurrence } from '../types/models';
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

function formatCompletedAt(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function TasksView() {
  const {
    users,
    currentUser,
    partner,
    tasks,
    taskCompletions,
    addTask,
    updateTask,
    toggleTaskComplete,
    reviveShoppingTask,
    restoreTaskFromHistory,
    deleteTaskCompletion,
    deleteTask,
    sendPartnerNotification,
  } = useApp();

  const [quickShopTitle, setQuickShopTitle] = useState('');
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [taskHistoryExpanded, setTaskHistoryExpanded] = useState(false);

  // Simple Task Sheet (Title, Recurrence, Due Date, Assignee, Memo)
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [assigneeId, setAssigneeId] = useState<string>('');
  const [dueDate, setDueDate] = useState('');
  const [recurrence, setRecurrence] = useState<TaskRecurrence>('none');
  const [memo, setMemo] = useState('');

  const shoppingActive = useMemo(
    () => tasks.filter((t) => t.list_type === 'shopping' && !t.is_completed),
    [tasks],
  );
  const shoppingHistory = useMemo(
    () => tasks.filter((t) => t.list_type === 'shopping' && t.is_completed),
    [tasks],
  );

  // Active non-shopping tasks (completed one-off tasks move into 完了履歴)
  const activeTasks = useMemo(
    () =>
      tasks
        .filter((t) => t.list_type !== 'shopping' && !t.is_completed)
        .sort((a, b) => (a.due_date ?? '9999-99-99').localeCompare(b.due_date ?? '9999-99-99')),
    [tasks],
  );

  // Combine saved task_completions + any legacy completed tasks not yet in task_completions
  const mergedTaskHistory = useMemo<TaskCompletion[]>(() => {
    const knownTaskIds = new Set(
      taskCompletions.map((c) => c.task_id).filter((id): id is string => Boolean(id)),
    );
    const legacyCompleted: TaskCompletion[] = tasks
      .filter((t) => t.list_type !== 'shopping' && t.is_completed && !knownTaskIds.has(t.id))
      .map((t) => ({
        id: `legacy-${t.id}`,
        household_id: t.household_id,
        task_id: t.id,
        task_title: t.title,
        list_type: t.list_type,
        recurrence_rule: t.recurrence_rule,
        completed_by: t.completed_by,
        completed_at: t.completed_at || t.created_at,
      }));
    return [...taskCompletions, ...legacyCompleted].sort((a, b) =>
      b.completed_at.localeCompare(a.completed_at),
    );
  }, [taskCompletions, tasks]);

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

  const openCreateSheet = () => {
    setEditingTaskId(null);
    setTitle('');
    setAssigneeId('');
    setDueDate('');
    setRecurrence('none');
    setMemo('');
    setSheetOpen(true);
  };

  const openEditSheet = (task: TaskItem) => {
    setEditingTaskId(task.id);
    setTitle(task.title);
    setAssigneeId(task.assignee_id ?? '');
    setDueDate(task.due_date ?? '');
    setRecurrence(task.recurrence_rule ?? 'none');
    setMemo(task.memo ?? '');
    setSheetOpen(true);
  };

  const handleSubmitTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const listType = recurrence !== 'none' ? 'routine' : 'project';

    if (editingTaskId) {
      updateTask(editingTaskId, {
        list_type: listType,
        title: title.trim(),
        assignee_id: assigneeId || null,
        due_date: dueDate || null,
        recurrence_rule: recurrence,
        memo: memo.trim() || null,
      });
    } else {
      addTask({
        list_type: listType,
        title: title.trim(),
        assignee_id: assigneeId || null,
        due_date: dueDate || null,
        recurrence_rule: recurrence,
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

      {/* SECTION 2: Unified Tasks + Completion History */}
      <section className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[13px] font-semibold text-[#8E8E93]">
            タスク ({activeTasks.length})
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
          {activeTasks.length === 0 ? (
            <p className="px-4 py-4 text-[14px] text-[#8E8E93]">タスクはありません</p>
          ) : (
            activeTasks.map((task, idx) => {
              const isRecurring = task.recurrence_rule && task.recurrence_rule !== 'none';
              const assigneeName = findUserName(task.assignee_id);

              return (
                <div
                  key={task.id}
                  className={`px-4 py-3 ${idx > 0 ? 'border-t border-[#E5E5EA]' : ''}`}
                >
                  <div className="flex items-start gap-2.5">
                    <button
                      type="button"
                      onClick={() => toggleTaskComplete(task.id)}
                      aria-label={`${task.title}を完了にする`}
                      className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-[#C7C7CC] text-transparent transition active:border-[#0F766E]"
                    >
                      <Check className="h-3 w-3" />
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditSheet(task)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[15px] font-medium text-[#1C1C1E]">{task.title}</span>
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
                      </div>

                      {assigneeName && (
                        <p className="mt-0.5 text-[12px] text-[#8E8E93]">{assigneeName}</p>
                      )}

                      {task.memo && (
                        <p className="mt-1 line-clamp-1 text-[12px] text-[#636366]">{task.memo}</p>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => deleteTask(task.id)}
                      aria-label="タスクを削除"
                      className="shrink-0 p-1 text-[#C7C7CC] hover:text-[#D9534F]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}

          {/* Collapsible Completed Task History */}
          {mergedTaskHistory.length > 0 && (
            <div className="border-t border-[#E5E5EA]">
              <button
                type="button"
                onClick={() => setTaskHistoryExpanded((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-[12px] font-medium text-[#8E8E93]"
              >
                <span>完了履歴 ({mergedTaskHistory.length})</span>
                {taskHistoryExpanded ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>

              {taskHistoryExpanded &&
                mergedTaskHistory.map((item) => {
                  const byName = findUserName(item.completed_by);
                  const isRec = item.recurrence_rule && item.recurrence_rule !== 'none';
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 border-t border-[#F2F2F7] px-4 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] text-[#636366]">{item.task_title}</p>
                        <p className="text-[11px] text-[#AEAEB2]">
                          {byName ? `${byName} · ` : ''}
                          {formatCompletedAt(item.completed_at)}
                          {isRec ? ` · ${RECURRENCE_LABELS[item.recurrence_rule]}` : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {!isRec && (
                          <button
                            type="button"
                            onClick={() => restoreTaskFromHistory(item)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-medium text-[#0F766E] active:bg-[#F2F2F7]"
                          >
                            <RotateCcw className="h-3 w-3" />
                            戻す
                          </button>
                        )}
                        {!item.id.startsWith('legacy-') && (
                          <button
                            type="button"
                            onClick={() => deleteTaskCompletion(item.id)}
                            aria-label="履歴を削除"
                            className="p-1 text-[#C7C7CC] hover:text-[#D9534F]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </section>

      {/* Create / Edit Task Sheet */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editingTaskId ? 'タスクを編集' : 'タスクを追加'}
        primaryAction={
          <button
            type="submit"
            form="task-upsert-form"
            className="h-8 rounded-full bg-[#0F766E] px-4 text-[13px] font-semibold text-white transition active:scale-95"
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

            <div className="border-t border-[#E5E5EA] px-4 py-2.5">
              <label htmlFor="task-memo" className="mb-1 block text-[12px] text-[#8E8E93]">
                メモ
              </label>
              <textarea
                id="task-memo"
                name="taskMemo"
                rows={3}
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="手順やURLなどのメモ..."
                className="w-full resize-none text-[14px] leading-relaxed outline-none placeholder:text-[#AEAEB2]"
              />
            </div>
          </div>
        </form>
      </BottomSheet>
    </div>
  );
}
