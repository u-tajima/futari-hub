import { Suspense, lazy, useEffect, useState } from 'react';
import {
  Bot,
  Calendar,
  CheckCircle2,
  Home,
  Images,
  SlidersHorizontal,
  Wallet,
  X,
} from 'lucide-react';
import { HomeView } from './components/HomeView';
import { PairingView } from './components/PairingView';
import { AppProvider, useApp } from './store/AppContext';
import type { TabId } from './types/models';

// 起動高速化: ホーム以外の画面・ドロワーは初回アクセス時まで遅延ロード
const CalendarView = lazy(() =>
  import('./components/CalendarView').then((m) => ({ default: m.CalendarView })),
);
const FinanceView = lazy(() =>
  import('./components/FinanceView').then((m) => ({ default: m.FinanceView })),
);
const TasksView = lazy(() =>
  import('./components/TasksView').then((m) => ({ default: m.TasksView })),
);
const AlbumView = lazy(() =>
  import('./components/AlbumView').then((m) => ({ default: m.AlbumView })),
);
const ChatView = lazy(() =>
  import('./components/ChatView').then((m) => ({ default: m.ChatView })),
);
const SettingsSheet = lazy(() =>
  import('./components/SettingsSheet').then((m) => ({ default: m.SettingsSheet })),
);

const NAV_ITEMS: { id: TabId; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'ホーム', icon: Home },
  { id: 'calendar', label: '予定', icon: Calendar },
  { id: 'finance', label: '家計', icon: Wallet },
  { id: 'tasks', label: 'タスク', icon: CheckCircle2 },
  { id: 'album', label: 'アルバム', icon: Images },
];

const TAB_TITLE: Record<TabId, string> = {
  home: 'ホーム',
  calendar: 'カレンダー',
  finance: '家計',
  tasks: 'タスク',
  album: 'アルバム',
};

function ViewFallback() {
  return (
    <div className="flex h-48 items-center justify-center">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#0F766E] border-t-transparent" />
    </div>
  );
}

function AppShell() {
  const {
    ready,
    needsManualLogin,
    loginWithLine,
    household,
    currentUser,
    inLineClient,
    toastMessage,
    ensureSectionLoaded,
  } = useApp();
  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);

  // タブ切替時・ドロワー開放時に必要なデータだけ遅延取得
  useEffect(() => {
    if (activeTab === 'finance') ensureSectionLoaded('finance');
    else if (activeTab === 'tasks') ensureSectionLoaded('tasks');
    else if (activeTab === 'album') ensureSectionLoaded('album');
    else if (activeTab === 'calendar') ensureSectionLoaded('album');
  }, [activeTab, ensureSectionLoaded]);

  useEffect(() => {
    if (aiDrawerOpen) ensureSectionLoaded('chat');
  }, [aiDrawerOpen, ensureSectionLoaded]);

  const openAlbum = (albumId?: string) => {
    setSelectedAlbumId(albumId ?? null);
    setActiveTab('album');
  };

  if (!ready) {
    return (
      <div className="mx-auto flex h-dvh w-full max-w-[480px] items-center justify-center bg-[#F2F2F7]">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#0F766E] border-t-transparent" />
      </div>
    );
  }

  if (needsManualLogin) {
    return (
      <div
        className="mx-auto flex h-dvh w-full max-w-[480px] flex-col items-center justify-center bg-[#F2F2F7] px-6"
        style={{
          paddingTop: 'env(safe-area-inset-top)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        <div className="w-full max-w-[340px] rounded-3xl bg-white p-7 text-center shadow-[0_8px_28px_rgba(0,0,0,0.06)]">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0F766E]/10 text-[#0F766E]">
            <Home className="h-7 w-7" />
          </div>
          <h1 className="text-[20px] font-bold tracking-tight text-[#1C1C1E]">Futari Hub</h1>
          <p className="mt-2 text-[13px] leading-relaxed text-[#636366]">
            続けるには LINE アカウントでログインしてください。
          </p>
          <button
            type="button"
            onClick={loginWithLine}
            className="mt-6 flex w-full items-center justify-center rounded-2xl bg-[#06C755] py-3.5 text-[15px] font-semibold text-white active:opacity-85"
          >
            LINEでログイン
          </button>
        </div>
      </div>
    );
  }

  if (!household) {
    return <PairingView />;
  }

  return (
    <div className="relative mx-auto flex h-dvh w-full max-w-[480px] flex-col overflow-hidden bg-[#F2F2F7] sm:shadow-2xl">
      {/* Minimal iOS-style Navigation Bar */}
      <header
        className="flex shrink-0 items-center justify-between bg-[#F2F2F7]/92 px-4 pb-2 backdrop-blur-xl"
        style={{
          paddingTop: inLineClient ? '8px' : 'calc(10px + env(safe-area-inset-top, 0px))',
        }}
      >
        <h1 className="text-[22px] font-bold tracking-tight text-[#1C1C1E]">
          {TAB_TITLE[activeTab]}
        </h1>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAiDrawerOpen(true)}
            aria-label="AI操作・通知ログを開く"
            className="flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[12px] font-medium text-[#0F766E] ring-1 ring-black/6 transition active:scale-95"
          >
            <Bot className="h-3.5 w-3.5" />
            <span>AI操作</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="設定を開く"
            className="flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-[12px] font-medium text-[#3C3C43] ring-1 ring-black/6 transition active:scale-95"
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: currentUser.accent_color }}
            />
            <span>{currentUser.display_name}</span>
            <SlidersHorizontal className="ml-0.5 h-3.5 w-3.5 text-[#8E8E93]" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
        {activeTab === 'home' && <HomeView onNavigate={setActiveTab} />}
        <Suspense fallback={<ViewFallback />}>
          {activeTab === 'calendar' && <CalendarView onOpenAlbum={openAlbum} />}
          {activeTab === 'finance' && <FinanceView onOpenAlbum={openAlbum} />}
          {activeTab === 'tasks' && <TasksView />}
          {activeTab === 'album' && (
            <AlbumView
              selectedAlbumId={selectedAlbumId}
              onSelectAlbum={setSelectedAlbumId}
              onNavigate={setActiveTab}
            />
          )}
        </Suspense>
      </main>

      {/* Subtle Floating Toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed left-1/2 z-50 w-auto max-w-[90%] -translate-x-1/2"
          style={{ bottom: 'calc(68px + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="rounded-full bg-[#1C1C1E]/92 px-4 py-2 text-[12px] font-medium text-white shadow-lg backdrop-blur-md">
            {toastMessage}
          </div>
        </div>
      )}

      {/* Standard iOS 5-Tab Bar */}
      <nav
        aria-label="メインナビゲーション"
        className="grid shrink-0 grid-cols-5 border-t border-[#E5E5EA] bg-white/92 pt-1.5 backdrop-blur-xl"
        style={{ paddingBottom: 'calc(6px + env(safe-area-inset-bottom, 0px))' }}
      >
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (id === 'album' && activeTab === 'album') {
                  setSelectedAlbumId(null);
                }
                setActiveTab(id);
              }}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 py-0.5 transition ${
                active ? 'text-[#0F766E]' : 'text-[#8E8E93]'
              }`}
            >
              <Icon className="h-[20px] w-[20px]" strokeWidth={active ? 2.2 : 1.75} />
              <span className="text-[10px] font-medium">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* AI Command / Notification Overlay */}
      {aiDrawerOpen && (
        <div className="fixed inset-0 z-40 mx-auto flex max-w-[480px] flex-col bg-[#F2F2F7]">
          <div
            className="flex shrink-0 items-center justify-between border-b border-[#E5E5EA] bg-white px-4 pb-2.5"
            style={{
              paddingTop: inLineClient ? '10px' : 'calc(12px + env(safe-area-inset-top, 0px))',
            }}
          >
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-[#0F766E]" />
              <span className="text-[16px] font-bold text-[#1C1C1E]">AI操作・通知ログ</span>
            </div>
            <button
              type="button"
              onClick={() => setAiDrawerOpen(false)}
              aria-label="閉じる"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] text-[#3C3C43]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div
            className="min-h-0 flex-1 overflow-hidden"
            style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
          >
            <Suspense fallback={<ViewFallback />}>
              <ChatView />
            </Suspense>
          </div>
        </div>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
