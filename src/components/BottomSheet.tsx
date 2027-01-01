import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerAction?: ReactNode;
  primaryAction?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

export function BottomSheet({
  open,
  onClose,
  title,
  subtitle,
  headerAction,
  primaryAction,
  children,
  footer,
}: BottomSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback light-dismiss for browsers without native closedby support (e.g., Safari)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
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

  return (
    <dialog
      ref={dialogRef}
      className="bottom-sheet-dialog"
      aria-labelledby={titleId}
      onClose={handleClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[20px] bg-[#F2F2F7] text-[#1C1C1E] shadow-2xl">
        <div className="flex shrink-0 flex-col items-center bg-[#F2F2F7] pt-2 pb-1">
          <div className="h-1 w-9 rounded-full bg-black/15" aria-hidden="true" />
        </div>

        {primaryAction ? (
          <header className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-[#E5E5EA] bg-[#F2F2F7] px-4 pt-1 pb-3">
            <div className="flex items-center justify-start">
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                aria-label="閉じる"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/8 text-[#3C3C43] transition active:scale-95"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-w-0 text-center">
              <h1
                id={titleId}
                className="truncate text-[16px] font-semibold tracking-tight text-[#1C1C1E]"
              >
                {title}
              </h1>
              {subtitle && <p className="mt-0.5 truncate text-[11px] text-[#8E8E93]">{subtitle}</p>}
            </div>
            <div className="flex shrink-0 items-center justify-end gap-1.5">
              {headerAction}
              {primaryAction}
            </div>
          </header>
        ) : (
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#E5E5EA] bg-[#F2F2F7] px-4 pt-1 pb-3">
            <div className="min-w-0">
              <h1 id={titleId} className="text-[16px] font-semibold tracking-tight text-[#1C1C1E]">
                {title}
              </h1>
              {subtitle && <p className="mt-0.5 text-[12px] text-[#8E8E93]">{subtitle}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {headerAction}
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                aria-label="閉じる"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/8 text-[#3C3C43] transition active:scale-95"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </header>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>

        {footer && (
          <div
            className="shrink-0 border-t border-[#E5E5EA] bg-[#F2F2F7] px-4 pt-3"
            style={{ paddingBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))' }}
          >
            {footer}
          </div>
        )}
        {!footer && (
          <div
            className="shrink-0"
            style={{ height: 'env(safe-area-inset-bottom, 0px)' }}
            aria-hidden="true"
          />
        )}
      </div>
    </dialog>
  );
}
