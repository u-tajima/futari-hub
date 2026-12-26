import { useMemo, useState } from 'react';
import {
  Bell,
  Check,
  ExternalLink,
  FolderKanban,
  Plus,
  RefreshCw,
  RotateCcw,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { formatJapaneseDate, getTodayKey } from '../lib/date';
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
    <div className="space-y-4 px-4 pt-3 pb-6">
      {/* Segmented Tabs */}
      <div className="grid grid-cols-3 rounded-2xl bg-stone-200/75 p-1 text-xs font-bold">
        {(
          [
            { id: 'shopping', label: '買い物', icon: ShoppingCart },
            { id: 'routine', label: '家事', icon: RefreshCw },
            { id: 'project', label: '手続き', icon: FolderKanban },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2 transition ${
              activeTab === id ? 'bg-white text-[#1F4D3F] shadow-2xs' : 'text-stone-500'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: SHOPPING LIST */}
      {activeTab === 'shopping' && (
        <div className="space-y-4">
          <form onSubmit={handleQuickAddShopping} className="flex gap-2">
            <input
              type="text"
              value={quickShopTitle}
              onChange={(e) => setQuickShopTitle(e.target.value)}
              placeholder="買うものを入力..."
              className="flex-1 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-sm shadow-2xs outline-none focus:border-[#1F4D3F]"
            />
            <button
              type="submit"
              aria-label="買い物を追加"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#1F4D3F] text-white shadow-xs transition active:scale-95"
            >
              <Plus className="h-5 w-5" />
            </button>
          </form>

          <section className="rounded-3xl border border-stone-200/80 bg-white p-4 shadow-2xs">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-bold text-stone-500">
                買うもの ({shoppingActive.length})
              </span>
              <button
                type="button"
                onClick={handleNotifyShopping}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 transition active:scale-95"
              >
                <Bell className="h-3 w-3" />
                相手に通知
              </button>
            </div>

            {shoppingActive.length === 0 ? (
              <p className="rounded-2xl bg-stone-50 py-6 text-center text-xs text-stone-400">
                未購入のアイテムはありません
              </p>
            ) : (
              <ul className="space-y-2">
                {shoppingActive.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center gap-3 rounded-2xl bg-stone-50/90 px-3 py-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => toggleTaskComplete(item.id)}
                      aria-label={`${item.title}を完了にする`}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-stone-300 bg-white text-transparent transition hover:border-[#1F4D3F]"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-stone-900">{item.title}</p>
                      {item.memo && <p className="text-[11px] text-stone-500">{item.memo}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteTask(item.id)}
                      aria-label="削除"
                      className="p-1 text-stone-300 hover:text-rose-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {shoppingHistory.length > 0 && (
            <section className="rounded-3xl border border-stone-200/60 bg-white/70 p-4">
              <p className="mb-2.5 text-xs font-bold text-stone-400">
                購入履歴（タップで復活）
              </p>
              <div className="flex flex-wrap gap-2">
                {shoppingHistory.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => reviveShoppingTask(item.id)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-600 transition active:scale-95 hover:border-emerald-700/40"
                  >
                    <RotateCcw className="h-3 w-3 text-emerald-700" />
                    {item.title}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 2: ROUTINE CHORES */}
      {activeTab === 'routine' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-xs font-bold text-stone-500">ルーティン家事</span>
            <button
              type="button"
              onClick={openNewTaskSheet}
              className="inline-flex items-center gap-1 rounded-full bg-[#1F4D3F] px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              追加
            </button>
          </div>

          {routines.map((task) => {
            const lastDate = task.completed_at
              ? new Date(task.completed_at).toLocaleDateString('ja-JP', {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : null;
            return (
              <div
                key={task.id}
                className="rounded-3xl border border-stone-200/80 bg-white p-4 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-bold text-stone-600">
                        {RECURRENCE_LABELS[task.recurrence_rule]}
                      </span>
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                        担当: {findUserName(task.assignee_id)}
                      </span>
                      {task.due_date && (
                        <span className="text-[11px] font-medium text-stone-500">
                          次回 {formatJapaneseDate(task.due_date)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-sm font-bold text-stone-900">{task.title}</p>
                    {lastDate && (
                      <p className="mt-1 text-[11px] text-stone-400">
                        前回完了: {findUserName(task.completed_by)} ({lastDate})
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleTaskComplete(task.id)}
                    className="shrink-0 rounded-xl bg-[#1F4D3F] px-3 py-2 text-xs font-bold text-white transition active:scale-95"
                  >
                    完了
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 3: PROJECTS / PROCEDURES */}
      {activeTab === 'project' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-xs font-bold text-stone-500">手続き・プロジェクト</span>
            <button
              type="button"
              onClick={openNewTaskSheet}
              className="inline-flex items-center gap-1 rounded-full bg-[#1F4D3F] px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              追加
            </button>
          </div>

          {projects.map((task) => {
            const doneSubs = task.subtasks.filter((s) => s.done).length;
            return (
              <div
                key={task.id}
                className={`rounded-3xl border p-4 shadow-2xs transition ${
                  task.is_completed
                    ? 'border-stone-200/60 bg-stone-50/80 opacity-70'
                    : 'border-stone-200/80 bg-white'
                }`}
              >
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => toggleTaskComplete(task.id)}
                    aria-label={`${task.title}の完了切替`}
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                      task.is_completed
                        ? 'border-[#1F4D3F] bg-[#1F4D3F] text-white'
                        : 'border-stone-300 bg-white text-transparent'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-bold text-stone-700">
                        {findUserName(task.assignee_id)}
                      </span>
                      {task.due_date && (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          期限 {formatJapaneseDate(task.due_date)}
                        </span>
                      )}
                    </div>

                    <p
                      className={`mt-1 text-sm font-bold ${
                        task.is_completed ? 'line-through text-stone-400' : 'text-stone-900'
                      }`}
                    >
                      {task.title}
                    </p>

                    {task.memo && <p className="mt-1 text-xs text-stone-500">{task.memo}</p>}

                    {task.url && (
                      <a
                        href={task.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline"
                      >
                        <ExternalLink className="h-3 w-3" />
                        関連リンクを開く
                      </a>
                    )}

                    {task.subtasks.length > 0 && (
                      <div className="mt-3 space-y-1.5 border-t border-stone-100 pt-2.5">
                        <p className="text-[11px] font-semibold text-stone-400">
                          サブタスク ({doneSubs}/{task.subtasks.length})
                        </p>
                        {task.subtasks.map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => toggleSubtask(task.id, st.id)}
                            className="flex w-full items-center gap-2 text-left text-xs"
                          >
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                st.done
                                  ? 'border-emerald-700 bg-emerald-700 text-white'
                                  : 'border-stone-300 bg-white text-transparent'
                              }`}
                            >
                              <Check className="h-3 w-3" />
                            </span>
                            <span
                              className={st.done ? 'line-through text-stone-400' : 'text-stone-700'}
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
                    className="p-1 text-stone-300 hover:text-rose-500"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* New Routine / Project Sheet */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={activeTab === 'routine' ? 'ルーティン家事を追加' : '手続き・プロジェクトを追加'}
        footer={
          <button
            type="submit"
            form="task-create-form"
            className="h-11 w-full rounded-xl bg-[#1F4D3F] text-sm font-bold text-white"
          >
            追加する
          </button>
        }
      >
        <form id="task-create-form" onSubmit={handleCreateTask} className="space-y-4">
          <div>
            <label htmlFor="task-title" className="block text-xs font-semibold text-stone-600">
              タイトル
            </label>
            <input
              id="task-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={activeTab === 'routine' ? '例: エアコンフィルター掃除' : '例: 住民票の手続き'}
              className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="task-assignee" className="block text-xs font-semibold text-stone-600">
                担当者
              </label>
              <select
                id="task-assignee"
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
              >
                <option value="">未定</option>
                <option value={currentUser.id}>{currentUser.display_name}</option>
                {partner && <option value={partner.id}>{partner.display_name}</option>}
              </select>
            </div>
            <div>
              <label htmlFor="task-due" className="block text-xs font-semibold text-stone-600">
                期限日
              </label>
              <input
                id="task-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#1F4D3F]"
              />
            </div>
          </div>

          {activeTab === 'routine' && (
            <div>
              <label htmlFor="task-rec" className="block text-xs font-semibold text-stone-600">
                繰り返し間隔
              </label>
              <select
                id="task-rec"
                value={recurrence}
                onChange={(e) => setRecurrence(e.target.value as TaskRecurrence)}
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
              >
                <option value="daily">毎日</option>
                <option value="weekly">毎週</option>
                <option value="biweekly">隔週</option>
                <option value="monthly">毎月</option>
              </select>
            </div>
          )}

          {activeTab === 'project' && (
            <>
              <div>
                <label htmlFor="task-sub" className="block text-xs font-semibold text-stone-600">
                  サブタスク（1行につき1つ）
                </label>
                <textarea
                  id="task-sub"
                  rows={3}
                  value={subtaskText}
                  onChange={(e) => setSubtaskText(e.target.value)}
                  placeholder={'必要書類を揃える\nオンライン申請する'}
                  className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-sm outline-none focus:border-[#1F4D3F]"
                />
              </div>

              <div>
                <label htmlFor="task-url" className="block text-xs font-semibold text-stone-600">
                  関連URL
                </label>
                <input
                  id="task-url"
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://..."
                  className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
                />
              </div>
            </>
          )}

          <div>
            <label htmlFor="task-memo" className="block text-xs font-semibold text-stone-600">
              メモ
            </label>
            <input
              id="task-memo"
              type="text"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
            />
          </div>
        </form>
      </BottomSheet>
    </div>
  );
}
