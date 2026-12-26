import { useState } from 'react';
import { CalendarDays, CheckSquare, Home, Settings, Wallet } from 'lucide-react';
import { CalendarView } from './components/CalendarView';
import { FinanceView } from './components/FinanceView';
import { HomeView } from './components/HomeView';
import { PairingView } from './components/PairingView';
import { SettingsSheet } from './components/SettingsSheet';
import { TasksView } from './components/TasksView';
import { AppProvider, useApp } from './store/AppContext';
import type { TabId } from './types/models';

const NAV_ITEMS: { id: TabId; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'ホーム', icon: Home },
  { id: 'calendar', label: '予定', icon: CalendarDays },
  { id: 'finance', label: '家計', icon: Wallet },
  { id: 'tasks', label: 'タスク', icon: CheckSquare },
];

function AppShell() {
  const { ready, household, currentUser, toastMessage } = useApp();
  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [settingsOpen, setSettingsOpen] = useState(false);

  if (!ready) {
    return (
      <div className="flex h-dvh w-full max-w-[480px] mx-auto items-center justify-center bg-[#F7F5F0]">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-[#1F4D3F] border-t-transparent" />
      </div>
    );
  }

  if (!household) {
    return <PairingView />;
  }

  return (
    <div className="relative mx-auto flex h-dvh w-full max-w-[480px] flex-col overflow-hidden bg-[#F7F5F0] shadow-xl sm:border-x sm:border-stone-200/80">
      {/* Header with Safe Area Top */}
      <header
        className="flex shrink-0 items-center justify-between border-b border-stone-200/70 bg-[#F7F5F0]/95 px-4 pb-2.5 backdrop-blur-md"
        style={{ paddingTop: 'calc(12px + env(safe-area-inset-top, 0px))' }}
      >
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#1F4D3F]">
            <svg viewBox="0 0 64 64" className="h-5 w-5" aria-hidden="true">
              <circle cx="24" cy="32" r="13" fill="#E8A57B" fillOpacity="0.95" />
              <circle cx="40" cy="32" r="13" fill="#8CC5B0" fillOpacity="0.92" />
              <path d="M32 21.6a13 13 0 0 0 0 20.8 13 13 0 0 0 0-20.8Z" fill="#F7F5F0" />
            </svg>
          </div>
          <div className="leading-tight">
            <h1 className="text-sm font-extrabold tracking-tight text-stone-900">Futari Hub</h1>
            <p className="text-[11px] font-medium text-stone-500">{household.name}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          aria-label="グループ・通知設定を開く"
          className="flex items-center gap-2 rounded-full border border-stone-200/90 bg-white py-1 pr-2.5 pl-1.5 shadow-2xs transition active:scale-95"
        >
          <span
            className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold text-white"
            style={{ backgroundColor: currentUser.accent_color }}
          >
            {currentUser.display_name.slice(0, 1)}
          </span>
          <Settings className="h-3.5 w-3.5 text-stone-500" />
        </button>
      </header>

      {/* Main Scrollable Viewport */}
      <main className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
        {activeTab === 'home' && <HomeView onNavigate={setActiveTab} />}
        {activeTab === 'calendar' && <CalendarView />}
        {activeTab === 'finance' && <FinanceView />}
        {activeTab === 'tasks' && <TasksView />}
      </main>

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed left-1/2 z-40 w-[calc(100%-32px)] max-w-[448px] -translate-x-1/2"
          style={{ bottom: 'calc(76px + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="rounded-2xl bg-stone-900/95 px-4 py-2.5 text-center text-xs font-semibold text-white shadow-lg">
            {toastMessage}
          </div>
        </div>
      )}

      {/* Bottom Tab Navigation with Safe Area Bottom */}
      <nav
        aria-label="メインナビゲーション"
        className="grid shrink-0 grid-cols-4 border-t border-stone-200/80 bg-white/95 pt-1.5 backdrop-blur-md"
        style={{ paddingBottom: 'calc(8px + env(safe-area-inset-bottom, 0px))' }}
      >
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 transition ${
                active ? 'text-[#1F4D3F]' : 'text-stone-400 hover:text-stone-600'
              }`}
            >
              <span
                className={`flex h-7 w-12 items-center justify-center rounded-full transition ${
                  active ? 'bg-[#E9F3EF]' : ''
                }`}
              >
                <Icon className="h-[19px] w-[19px]" strokeWidth={active ? 2.4 : 1.9} />
              </span>
              <span className={`text-[10px] ${active ? 'font-bold' : 'font-medium'}`}>{label}</span>
            </button>
          );
        })}
      </nav>

      <SettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} />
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
