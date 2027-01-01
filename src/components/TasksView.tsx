import { useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  GripVertical,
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
    toggleSubtask,
    nestTaskAsSubtask,
    promoteSubtaskToTask,
    restoreTaskFromHistory,
    deleteTaskCompletion,
    deleteTask,
    sendPartnerNotification,
  } = useApp();

  const [quickShopTitle, setQuickShopTitle] = useState('');
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [taskHistoryExpanded, setTaskHistoryExpanded] = useState(false);
  const [expandedSubtaskIds, setExpandedSubtaskIds] = useState<Record<string, boolean>>({});

  // Pointer-based drag & drop state (works on both iOS Safari touch & desktop mouse)
  const taskRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [draggingTask, setDraggingTask] = useState<{
    id: string;
    title: string;
    x: number;
    y: number;
  } | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  // Simple Task Sheet (no 詳細設定 / no サブタスク欄 — drag & drop to nest!)
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [assigneeId, setAssigneeId] = useState<string>('');
  const [dueDate, setDueDate] = useState('');
  const [recurrence, setRecurrence] = useState<TaskRecurrence>('none');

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

  const toggleSubtasksExpanded = (taskId: string) => {
    setExpandedSubtaskIds((prev) => ({ ...prev, [taskId]: !prev[taskId] }));
  };

  const openCreateSheet = () => {
    setEditingTaskId(null);
    setTitle('');
    setAssigneeId('');
    setDueDate('');
    setRecurrence('none');
    setSheetOpen(true);
  };

  const openEditSheet = (task: TaskItem) => {
    setEditingTaskId(task.id);
    setTitle(task.title);
    setAssigneeId(task.assignee_id ?? '');
    setDueDate(task.due_date ?? '');
    setRecurrence(task.recurrence_rule ?? 'none');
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
      });
    } else {
      addTask({
        list_type: listType,
        title: title.trim(),
        assignee_id: assigneeId || null,
        due_date: dueDate || null,
        recurrence_rule: recurrence,
      });
    }
    setSheetOpen(false);
  };

  const findDropTarget = (clientX: number, clientY: number, draggingId: string): string | null => {
    for (const [id, el] of taskRowRefs.current.entries()) {
      if (id === draggingId) continue;
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return id;
      }
    }
    return null;
  };

  const handleDragStart = (e: React.PointerEvent<HTMLButtonElement>, task: TaskItem) => {
    if (task.subtasks.length > 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingTask({ id: task.id, title: task.title, x: e.clientX, y: e.clientY });
    setDropTargetId(null);
  };

  const handleDragMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!draggingTask) return;
    e.preventDefault();
    setDraggingTask((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null));
    setDropTargetId(findDropTarget(e.clientX, e.clientY, draggingTask.id));
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!draggingTask) return;
    e.preventDefault();
    const targetId = findDropTarget(e.clientX, e.clientY, draggingTask.id);
    if (targetId) {
      nestTaskAsSubtask(draggingTask.id, targetId);
      setExpandedSubtaskIds((prev) => ({ ...prev, [targetId]: true }));
    }
    setDraggingTask(null);
    setDropTargetId(null);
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

      {/* SECTION 2: Unified Tasks + Drag-to-Nest Subtasks + Completion History */}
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
              const doneSubs = task.subtasks.filter((s) => s.done).length;
              const isSubsExpanded = Boolean(expandedSubtaskIds[task.id]);
              const isDragging = draggingTask?.id === task.id;
              const isDropTarget = dropTargetId === task.id;

              return (
                <div
                  key={task.id}
                  ref={(el) => {
                    if (el) taskRowRefs.current.set(task.id, el);
                    else taskRowRefs.current.delete(task.id);
                  }}
                  className={`px-4 py-3 transition ${
                    idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                  } ${isDragging ? 'opacity-35' : ''} ${
                    isDropTarget ? 'bg-[#F0FDFA] ring-2 ring-inset ring-[#0F766E]' : ''
                  }`}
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

                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => openEditSheet(task)}
                        className="flex w-full items-start justify-between gap-2 text-left"
                      >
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
                      </button>

                      {(assigneeName || task.subtasks.length > 0) && (
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[#8E8E93]">
                          {assigneeName && <span>{assigneeName}</span>}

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
                        </div>
                      )}

                      {task.subtasks.length > 0 && isSubsExpanded && (
                        <div className="mt-2 space-y-1.5 border-t border-[#F2F2F7] pt-2">
                          {task.subtasks.map((st) => (
                            <div key={st.id} className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => toggleSubtask(task.id, st.id)}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left text-[13px]"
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
                                  className={`truncate ${
                                    st.done ? 'line-through text-[#8E8E93]' : 'text-[#3C3C43]'
                                  }`}
                                >
                                  {st.title}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => promoteSubtaskToTask(task.id, st.id)}
                                aria-label={`${st.title}を独立タスクに戻す`}
                                className="shrink-0 p-1 text-[#C7C7CC] active:text-[#0F766E]"
                              >
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {task.subtasks.length === 0 && (
                        <button
                          type="button"
                          onPointerDown={(e) => handleDragStart(e, task)}
                          onPointerMove={handleDragMove}
                          onPointerUp={handleDragEnd}
                          onPointerCancel={() => {
                            setDraggingTask(null);
                            setDropTargetId(null);
                          }}
                          aria-label={`${task.title}をドラッグして別タスクの下に入れる`}
                          className="touch-none cursor-grab p-1 text-[#C7C7CC] active:cursor-grabbing active:text-[#0F766E]"
                        >
                          <GripVertical className="h-4 w-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => deleteTask(task.id)}
                        aria-label="タスクを削除"
                        className="p-1 text-[#C7C7CC] hover:text-[#D9534F]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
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

      {/* Floating Drag Preview */}
      {draggingTask && (
        <div
          className="pointer-events-none fixed z-50 max-w-[260px] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-white/95 px-3.5 py-2 text-[14px] font-medium text-[#1C1C1E] shadow-xl ring-1 ring-[#0F766E]/30 backdrop-blur-sm"
          style={{ left: draggingTask.x, top: draggingTask.y }}
        >
          <p className="truncate">{draggingTask.title}</p>
        </div>
      )}

      {/* Simple Create / Edit Task Sheet */}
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
          </div>
        </form>
      </BottomSheet>
    </div>
  );
}
