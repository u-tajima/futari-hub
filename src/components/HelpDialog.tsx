import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, X } from 'lucide-react';
import { getMcpEndpointUrl } from '../lib/supabaseRepo';

export type HelpTopic = 'mcp' | 'homescreen' | 'google' | 'ai' | 'invite';

interface HelpDialogProps {
  open: boolean;
  initialTopic?: HelpTopic | null;
  onClose: () => void;
  onCopied?: (msg: string) => void;
}

const LIFF_ID = (import.meta.env.VITE_LIFF_ID as string | undefined)?.trim() || '2013448328-s2zSkKNM';
const LIFF_URL = `https://liff.line.me/${LIFF_ID}`;

export function HelpDialog({ open, initialTopic = null, onClose, onCopied }: HelpDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [copiedId, setCopiedId] = useState<'mcp' | 'liff' | null>(null);
  const mcpUrl = getMcpEndpointUrl();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback light-dismiss for Safari (no native closedby support)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const card = dialog.firstElementChild;
      const rect = (card ?? dialog).getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const handleClose = () => {
    const dialog = dialogRef.current;
    if (dialog) dialog.returnValue = '';
    onClose();
  };

  const handleCopy = async (value: string, id: 'mcp' | 'liff', label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
      onCopied?.(`${label}をコピーしました`);
    } catch {
      onCopied?.(value);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="help-popup-dialog"
      aria-labelledby={titleId}
      onClose={handleClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-3xl bg-[#F2F2F7] text-[#1C1C1E] shadow-2xl">
        <header className="flex shrink-0 items-center justify-between border-b border-[#E5E5EA] px-4 py-3">
          <h1 id={titleId} className="text-[15px] font-semibold tracking-tight text-[#1C1C1E]">
            連携手順・ヘルプ
          </h1>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="ヘルプを閉じる"
            className="flex h-7 w-7 items-center justify-center rounded-full bg-black/8 text-[#3C3C43] transition active:scale-95"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="no-scrollbar min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3.5 text-[13px] leading-relaxed text-[#3C3C43]">
          {/* 1. Gemini MCP */}
          <details
            key={`mcp-${open}-${initialTopic}`}
            open={initialTopic === 'mcp'}
            className="group overflow-hidden rounded-2xl bg-white"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 font-semibold text-[#1C1C1E] [&::-webkit-details-marker]:hidden">
              <span>Gemini アプリ（MCP）連携</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-[#8E8E93] transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-2.5 border-t border-[#E5E5EA] px-4 py-3 text-[12px]">
              <ol className="list-decimal space-y-1.5 pl-4">
                <li>設定画面の「接続トークンを発行」からトークン（<code>fhm_...</code>）をコピーします。</li>
                <li>
                  <code>gemini.google.com</code> の「設定 → 連携アプリ → カスタムアプリ（MCP）」で以下の URL を登録します。
                </li>
                <li>開いた認可画面でトークンを貼り付けて許可すれば連携完了です。</li>
              </ol>
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] px-3 py-2">
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#1C1C1E]">
                  {mcpUrl}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy(mcpUrl, 'mcp', 'MCP サーバーURL')}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-medium text-[#0F766E]"
                >
                  {copiedId === 'mcp' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  コピー
                </button>
              </div>
              <p className="text-[11px] text-[#8E8E93]">
                設定画面のゴミ箱アイコンからトークンを削除すると、Gemini からのアクセスは即座に停止されます。
              </p>
            </div>
          </details>

          {/* 2. Home Screen */}
          <details
            key={`hs-${open}-${initialTopic}`}
            open={initialTopic === 'homescreen'}
            className="group overflow-hidden rounded-2xl bg-white"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 font-semibold text-[#1C1C1E] [&::-webkit-details-marker]:hidden">
              <span>ホーム画面に追加（iPhone）</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-[#8E8E93] transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-2.5 border-t border-[#E5E5EA] px-4 py-3 text-[12px]">
              <div>
                <p className="font-semibold text-[#1C1C1E]">LINE版を 1 タップ起動（おすすめ・再ログイン不要）</p>
                <ol className="mt-1 list-decimal space-y-1 pl-4">
                  <li>iPhone 標準の「ショートカット」アプリで新規作成し、アクション「URL を開く」を追加。</li>
                  <li>下の LIFF URL を設定し、共有メニューから「ホーム画面に追加」。</li>
                </ol>
                <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] px-3 py-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#1C1C1E]">
                    {LIFF_URL}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(LIFF_URL, 'liff', 'LIFF URL')}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-medium text-[#0F766E]"
                  >
                    {copiedId === 'liff' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    コピー
                  </button>
                </div>
              </div>
              <div className="border-t border-[#E5E5EA] pt-2">
                <p className="font-semibold text-[#1C1C1E]">Safari から追加する場合</p>
                <p className="mt-0.5 text-[11px] text-[#636366]">
                  共有 →「ホーム画面に追加」の画面で「Web アプリとして開く」を OFF にして追加すると、Safari とログイン状態が共有されます。
                </p>
              </div>
            </div>
          </details>

          {/* 3. Google Calendar & Photos */}
          <details
            key={`google-${open}-${initialTopic}`}
            open={initialTopic === 'google'}
            className="group overflow-hidden rounded-2xl bg-white"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 font-semibold text-[#1C1C1E] [&::-webkit-details-marker]:hidden">
              <span>Google カレンダー・フォト連携</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-[#8E8E93] transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-1.5 border-t border-[#E5E5EA] px-4 py-3 text-[12px]">
              <p>
                <span className="font-semibold text-[#1C1C1E]">カレンダー:</span>{' '}
                「予定」タブ上部の Google 連携から接続すると双方向同期できます。
              </p>
              <p>
                <span className="font-semibold text-[#1C1C1E]">フォト:</span>{' '}
                「アルバム」タブから Google フォトで選んだ写真だけを安全に取り込めます。
              </p>
            </div>
          </details>

          {/* 4. LINE Bot & AI */}
          <details
            key={`ai-${open}-${initialTopic}`}
            open={initialTopic === 'ai'}
            className="group overflow-hidden rounded-2xl bg-white"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 font-semibold text-[#1C1C1E] [&::-webkit-details-marker]:hidden">
              <span>LINE Bot・AI 操作の使い方</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-[#8E8E93] transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-1.5 border-t border-[#E5E5EA] px-4 py-3 text-[12px]">
              <p>LINE トークまたは画面右上の「AI操作」から自然な日本語で登録・照会できます。</p>
              <ul className="list-disc space-y-1 pl-4 text-[#636366]">
                <li>「帰りに牛乳と卵買って」「牛乳買った」</li>
                <li>「夕飯いらない、21時帰り」</li>
                <li>「昨日スーパーで3200円立て替えた」</li>
                <li>「明日の19時にディナー」</li>
                <li>確認:「今日」「明日」「今週」「買い物」「タスク」「精算」「残高」</li>
              </ul>
            </div>
          </details>

          {/* 5. Partner invite */}
          <details
            key={`invite-${open}-${initialTopic}`}
            open={initialTopic === 'invite'}
            className="group overflow-hidden rounded-2xl bg-white"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 font-semibold text-[#1C1C1E] [&::-webkit-details-marker]:hidden">
              <span>パートナー招待・グループ参加</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-[#8E8E93] transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-1.5 border-t border-[#E5E5EA] px-4 py-3 text-[12px]">
              <p>
                設定画面の「LINEでパートナーを招待する」からリンクを送るか、招待コードを共有してください。1 グループにつき最大 2 人まで参加できます。
              </p>
            </div>
          </details>
        </div>
      </div>
    </dialog>
  );
}
