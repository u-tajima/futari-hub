import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  ExternalLink,
  Images,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { formatCurrency, formatJapaneseDate, getTodayKey } from '../lib/date';
import { openExternalLink } from '../lib/liff';
import { useApp } from '../store/AppContext';
import type { Album, AlbumPhoto, TabId } from '../types/models';
import { BottomSheet } from './BottomSheet';

const PHOTOS_PICKER_ENABLE_URL =
  'https://console.cloud.google.com/apis/library/photospicker.googleapis.com';

interface AlbumViewProps {
  selectedAlbumId: string | null;
  onSelectAlbum: (albumId: string | null) => void;
  onNavigate: (tab: TabId) => void;
}

export function AlbumView({ selectedAlbumId, onSelectAlbum, onNavigate }: AlbumViewProps) {
  const {
    currentUser,
    events,
    transactions,
    albums,
    albumPhotos,
    addAlbum,
    updateAlbum,
    deleteAlbum,
    connectGoogleCalendar,
    startGooglePhotosPicker,
    importGooglePhotosSession,
    uploadLocalPhotos,
    deleteAlbumPhoto,
    setAlbumCover,
  } = useApp();

  // Create / Edit Album Sheet
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingAlbum, setEditingAlbum] = useState<Album | null>(null);
  const [title, setTitle] = useState('');
  const [albumDate, setAlbumDate] = useState(getTodayKey());
  const [memo, setMemo] = useState('');
  const [googlePhotosUrl, setGooglePhotosUrl] = useState('');
  const [linkedEventId, setLinkedEventId] = useState('');
  const [linkedTxId, setLinkedTxId] = useState('');

  // Google Photos Picker session state
  const [pendingPickerSession, setPendingPickerSession] = useState<{
    sessionId: string;
    albumId: string;
    pickerUri: string;
  } | null>(null);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerNeedsReconnect, setPickerNeedsReconnect] = useState(false);
  const [uploadingLocal, setUploadingLocal] = useState(false);

  // Native <dialog> Lightbox
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const lightboxRef = useRef<HTMLDialogElement>(null);

  const selectedAlbum = useMemo(
    () => (selectedAlbumId ? albums.find((a) => a.id === selectedAlbumId) ?? null : null),
    [albums, selectedAlbumId],
  );

  const photosOfSelected = useMemo(
    () =>
      selectedAlbum
        ? albumPhotos.filter((p) => p.album_id === selectedAlbum.id)
        : [],
    [albumPhotos, selectedAlbum],
  );

  const photoCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of albumPhotos) {
      map.set(p.album_id, (map.get(p.album_id) ?? 0) + 1);
    }
    return map;
  }, [albumPhotos]);

  const eventsMap = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
  const txMap = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);

  const sortedEventsForSelect = useMemo(
    () =>
      [...events]
        .filter((e) => !(e.source === 'google' && !e.is_details_revealed))
        .sort((a, b) => b.start_at.localeCompare(a.start_at))
        .slice(0, 40),
    [events],
  );

  const sortedTxsForSelect = useMemo(
    () =>
      [...transactions]
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 40),
    [transactions],
  );

  // Auto-check Google Photos Picker when user returns from external browser
  useEffect(() => {
    if (!pendingPickerSession) return;
    const handleVisible = () => {
      if (document.visibilityState === 'visible') {
        void handleCheckPickerImport();
      }
    };
    document.addEventListener('visibilitychange', handleVisible);
    return () => document.removeEventListener('visibilitychange', handleVisible);
  }, [pendingPickerSession]);

  // Lightbox native <dialog> sync
  useEffect(() => {
    const dialog = lightboxRef.current;
    if (!dialog) return;
    if (lightboxIndex !== null && !dialog.open) {
      dialog.showModal();
    } else if (lightboxIndex === null && dialog.open) {
      dialog.close();
    }
  }, [lightboxIndex]);

  const openCreateSheet = () => {
    setEditingAlbum(null);
    setTitle('');
    setAlbumDate(getTodayKey());
    setMemo('');
    setGooglePhotosUrl('');
    setLinkedEventId('');
    setLinkedTxId('');
    setEditorOpen(true);
  };

  const openEditSheet = (album: Album) => {
    setEditingAlbum(album);
    setTitle(album.title);
    setAlbumDate(album.album_date ?? getTodayKey());
    setMemo(album.memo ?? '');
    setGooglePhotosUrl(album.google_photos_url ?? '');
    setLinkedEventId(album.linked_event_id ?? '');
    setLinkedTxId(album.linked_transaction_id ?? '');
    setEditorOpen(true);
  };

  const handleSaveAlbum = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    if (editingAlbum) {
      updateAlbum(editingAlbum.id, {
        title: title.trim(),
        album_date: albumDate || null,
        memo: memo.trim() || null,
        google_photos_url: googlePhotosUrl.trim() || null,
        linked_event_id: linkedEventId || null,
        linked_transaction_id: linkedTxId || null,
      });
    } else {
      const created = addAlbum({
        title: title.trim(),
        album_date: albumDate || null,
        memo: memo.trim() || null,
        google_photos_url: googlePhotosUrl.trim() || null,
        linked_event_id: linkedEventId || null,
        linked_transaction_id: linkedTxId || null,
      });
      if (created) onSelectAlbum(created.id);
    }
    setEditorOpen(false);
  };

  const handleStartGooglePicker = async (albumId: string) => {
    if (!currentUser.google_connected) {
      await connectGoogleCalendar();
      return;
    }
    setPickerLoading(true);
    setPickerNeedsReconnect(false);
    try {
      const res = await startGooglePhotosPicker();
      if (res.ok && res.sessionId && res.pickerUri) {
        setPendingPickerSession({
          sessionId: res.sessionId,
          albumId,
          pickerUri: res.pickerUri,
        });
      } else if (res.needsReconnect) {
        setPickerNeedsReconnect(true);
      }
    } finally {
      setPickerLoading(false);
    }
  };

  const handleCheckPickerImport = async () => {
    if (!pendingPickerSession || pickerLoading) return;
    setPickerLoading(true);
    try {
      const res = await importGooglePhotosSession(
        pendingPickerSession.sessionId,
        pendingPickerSession.albumId,
      );
      if (res.ok && res.ready) {
        setPendingPickerSession(null);
      }
    } finally {
      setPickerLoading(false);
    }
  };

  const handleLocalFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!selectedAlbum || !e.target.files?.length) return;
    setUploadingLocal(true);
    try {
      await uploadLocalPhotos(selectedAlbum.id, e.target.files);
    } finally {
      setUploadingLocal(false);
      e.target.value = '';
    }
  };

  const formatShortDate = (dateKey: string) => {
    const [y, m, d] = dateKey.split('-').map(Number);
    return `${y}/${m}/${d}`;
  };

  const activePhoto: AlbumPhoto | null =
    lightboxIndex !== null ? (photosOfSelected[lightboxIndex] ?? null) : null;

  // ========== DETAIL VIEW ==========
  if (selectedAlbum) {
    const linkedEv = selectedAlbum.linked_event_id
      ? eventsMap.get(selectedAlbum.linked_event_id)
      : null;
    const linkedTx = selectedAlbum.linked_transaction_id
      ? txMap.get(selectedAlbum.linked_transaction_id)
      : null;

    return (
      <div className="space-y-4 px-4 pt-1 pb-8">
        {/* Top Back + Edit Row */}
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => onSelectAlbum(null)}
            className="inline-flex items-center gap-1 text-[14px] font-medium text-[#0F766E] active:opacity-60"
          >
            <ArrowLeft className="h-4 w-4" />
            アルバム一覧
          </button>

          <button
            type="button"
            onClick={() => openEditSheet(selectedAlbum)}
            className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[12px] font-medium text-[#3C3C43] ring-1 ring-black/6"
          >
            <Pencil className="h-3.5 w-3.5" />
            編集・連携
          </button>
        </div>

        {/* Album Header Card */}
        <section className="rounded-2xl bg-white p-4 ring-1 ring-black/4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-[12px] text-[#8E8E93] tabular-nums">
                {selectedAlbum.album_date
                  ? formatJapaneseDate(selectedAlbum.album_date)
                  : '日付未設定'}
                {' · '}
                {photosOfSelected.length}枚
              </p>
              <h2 className="mt-0.5 text-[18px] font-bold text-[#1C1C1E]">
                {selectedAlbum.title}
              </h2>
            </div>

            {selectedAlbum.google_photos_url && (
              <button
                type="button"
                onClick={() => openExternalLink(selectedAlbum.google_photos_url!)}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#0F766E]/10 px-3 py-1.5 text-[12px] font-semibold text-[#0F766E] transition active:scale-95"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Googleフォト
              </button>
            )}
          </div>

          {selectedAlbum.memo && (
            <p className="mt-2 text-[13px] leading-relaxed text-[#636366]">
              {selectedAlbum.memo}
            </p>
          )}

          {/* Cross-Feature Links (Calendar Event / Finance Expense) */}
          {(linkedEv || linkedTx) && (
            <div className="mt-3 flex flex-wrap gap-2 border-t border-[#E5E5EA] pt-3">
              {linkedEv && (
                <button
                  type="button"
                  onClick={() => onNavigate('calendar')}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3 py-1.5 text-[12px] font-medium text-[#1C1C1E] transition active:scale-95"
                >
                  <Calendar className="h-3.5 w-3.5 shrink-0 text-[#0F766E]" />
                  <span className="truncate">{linkedEv.title}</span>
                </button>
              )}

              {linkedTx && (
                <button
                  type="button"
                  onClick={() => onNavigate('finance')}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3 py-1.5 text-[12px] font-medium text-[#1C1C1E] transition active:scale-95"
                >
                  <Wallet className="h-3.5 w-3.5 shrink-0 text-[#D97757]" />
                  <span className="truncate">
                    {linkedTx.merchant_name || linkedTx.category}{' '}
                    {formatCurrency(linkedTx.amount)}
                  </span>
                </button>
              )}
            </div>
          )}
        </section>

        {/* Action Strip: Google Photos Picker + Local Upload */}
        <section className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={pickerLoading}
            onClick={() => void handleStartGooglePicker(selectedAlbum.id)}
            className="flex items-center justify-center gap-1.5 rounded-2xl bg-[#0F766E] py-3 text-[13px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-50"
          >
            <CloudDownload className="h-4 w-4" />
            <span>
              {currentUser.google_connected ? 'Googleフォトから選ぶ' : 'Google連携して選ぶ'}
            </span>
          </button>

          <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-2xl bg-white py-3 text-[13px] font-semibold text-[#1C1C1E] ring-1 ring-black/6 transition active:scale-[0.98]">
            <Upload className="h-4 w-4 text-[#0F766E]" />
            <span>{uploadingLocal ? '追加中...' : '端末から追加'}</span>
            <input
              type="file"
              accept="image/*"
              multiple
              disabled={uploadingLocal}
              onChange={(e) => void handleLocalFileChange(e)}
              className="hidden"
            />
          </label>
        </section>

        {/* Pending Google Photos Picker Banner */}
        {pendingPickerSession && pendingPickerSession.albumId === selectedAlbum.id && (
          <div className="space-y-2.5 rounded-2xl bg-[#0F766E]/8 p-3.5 ring-1 ring-[#0F766E]/20">
            <p className="text-[13px] font-medium text-[#1C1C1E]">
              Googleフォトで写真を選択後、下のボタンで取り込んでください
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={pickerLoading}
                onClick={() => void handleCheckPickerImport()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0F766E] py-2 text-[13px] font-semibold text-white disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${pickerLoading ? 'animate-spin' : ''}`} />
                {pickerLoading ? '取り込み中...' : '選んだ写真を取り込む'}
              </button>
              <button
                type="button"
                onClick={() => openExternalLink(pendingPickerSession.pickerUri)}
                className="rounded-xl bg-white px-3 py-2 text-[12px] font-medium text-[#0F766E] ring-1 ring-black/6"
              >
                再表示
              </button>
            </div>
          </div>
        )}

        {/* Reconnect / Enable Photos Picker API Guidance */}
        {pickerNeedsReconnect && (
          <div className="space-y-2 rounded-2xl bg-white p-3.5 text-[12px] leading-relaxed text-[#3C3C43] ring-1 ring-amber-300/60">
            <p className="font-semibold text-[#1C1C1E]">
              Google Photos Picker を使うには初回のみ権限の更新が必要です
            </p>
            <p>
              1. Google Cloud で「Photos Picker API」を有効化
              <br />
              2. 下の「Google再連携」でフォト選択の権限を許可
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => openExternalLink(PHOTOS_PICKER_ENABLE_URL)}
                className="flex-1 rounded-xl bg-[#F2F2F7] py-2 text-center font-medium text-[#1C1C1E]"
              >
                APIを有効化
              </button>
              <button
                type="button"
                onClick={() => void connectGoogleCalendar()}
                className="flex-1 rounded-xl bg-[#0F766E] py-2 text-center font-semibold text-white"
              >
                Google再連携
              </button>
            </div>
          </div>
        )}

        {/* Photo Grid (3 columns) */}
        {photosOfSelected.length === 0 ? (
          <div className="rounded-2xl bg-white px-4 py-12 text-center ring-1 ring-black/4">
            <Images className="mx-auto h-8 w-8 text-[#C7C7CC]" />
            <p className="mt-2 text-[14px] font-medium text-[#636366]">まだ写真がありません</p>
            <p className="mt-1 text-[12px] text-[#8E8E93]">
              「Googleフォトから選ぶ」か「端末から追加」で写真をまとめられます
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1 overflow-hidden rounded-2xl">
            {photosOfSelected.map((photo, idx) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => setLightboxIndex(idx)}
                className="relative aspect-square w-full bg-[#E5E5EA] transition active:opacity-80"
              >
                <img
                  src={photo.photo_url}
                  alt={photo.caption || photo.filename || `${selectedAlbum.title} ${idx + 1}`}
                  loading={idx < 6 ? undefined : 'lazy'}
                  fetchPriority={idx === 0 ? 'high' : undefined}
                  className="block h-full w-full object-cover"
                />
                {selectedAlbum.cover_photo_url === photo.photo_url && (
                  <span className="absolute top-1.5 left-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/55 text-white">
                    <Star className="h-3 w-3 fill-current" />
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Native <dialog> Lightbox */}
        <dialog
          ref={lightboxRef}
          closedby="any"
          onClose={() => setLightboxIndex(null)}
          onClick={(e) => {
            if (e.target === lightboxRef.current) setLightboxIndex(null);
          }}
          className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none bg-black/95 p-0 text-white backdrop:bg-black/90"
        >
          {activePhoto && lightboxIndex !== null && (
            <div className="mx-auto flex h-dvh max-w-[480px] flex-col">
              <div
                className="flex shrink-0 items-center justify-between px-4 pb-3"
                style={{ paddingTop: 'calc(14px + env(safe-area-inset-top, 0px))' }}
              >
                <span className="text-[13px] font-medium text-white/80 tabular-nums">
                  {lightboxIndex + 1} / {photosOfSelected.length}
                </span>
                <button
                  type="button"
                  onClick={() => setLightboxIndex(null)}
                  aria-label="閉じる"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="relative flex min-h-0 flex-1 items-center justify-center px-2">
                <img
                  src={activePhoto.photo_url}
                  alt={activePhoto.caption || activePhoto.filename || '写真'}
                  className="block max-h-full max-w-full rounded-lg object-contain"
                />

                {lightboxIndex > 0 && (
                  <button
                    type="button"
                    aria-label="前の写真"
                    onClick={() => setLightboxIndex(lightboxIndex - 1)}
                    className="absolute left-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                )}

                {lightboxIndex < photosOfSelected.length - 1 && (
                  <button
                    type="button"
                    aria-label="次の写真"
                    onClick={() => setLightboxIndex(lightboxIndex + 1)}
                    className="absolute right-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                )}
              </div>

              <div
                className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3"
                style={{ paddingBottom: 'calc(16px + env(safe-area-inset-bottom, 0px))' }}
              >
                <button
                  type="button"
                  onClick={() => setAlbumCover(selectedAlbum.id, activePhoto.photo_url)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-2 text-[13px] font-medium text-white"
                >
                  <Star className="h-4 w-4" />
                  カバーに設定
                </button>
                <button
                  type="button"
                  onClick={() => {
                    deleteAlbumPhoto(activePhoto.id);
                    setLightboxIndex(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-2 text-[13px] font-medium text-[#FCA5A5]"
                >
                  <Trash2 className="h-4 w-4" />
                  削除
                </button>
              </div>
            </div>
          )}
        </dialog>

        {renderEditorSheet()}
      </div>
    );
  }

  // ========== ALBUMS GRID VIEW ==========
  function renderEditorSheet() {
    return (
      <BottomSheet
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingAlbum ? 'アルバムを編集' : '新しいアルバム'}
        footer={
          <div className="flex items-center gap-2">
            {editingAlbum && (
              <button
                type="button"
                onClick={() => {
                  deleteAlbum(editingAlbum.id);
                  setEditorOpen(false);
                  onSelectAlbum(null);
                }}
                aria-label="アルバムを削除"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-[#D9534F]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="submit"
              form="album-editor-form"
              className="h-11 flex-1 rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white"
            >
              {editingAlbum ? '保存' : '作成'}
            </button>
          </div>
        }
      >
        <form id="album-editor-form" onSubmit={handleSaveAlbum} className="space-y-4">
          <div className="overflow-hidden rounded-2xl bg-white">
            <input
              id="album-title"
              name="albumTitle"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="アルバム名（例: 箱根旅行・結婚記念日）"
              className="w-full px-4 py-3 text-[15px] outline-none"
              required
            />
            <div className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-2.5 text-[14px]">
              <label htmlFor="album-date" className="text-[#8E8E93]">
                日付
              </label>
              <input
                id="album-date"
                name="albumDate"
                type="date"
                value={albumDate}
                onChange={(e) => setAlbumDate(e.target.value)}
                className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[14px] outline-none"
              />
            </div>
            <textarea
              id="album-memo"
              name="albumMemo"
              rows={2}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="メモ（任意）"
              className="w-full resize-none border-t border-[#E5E5EA] px-4 py-3 text-[14px] outline-none"
            />
          </div>

          {/* Google Photos Shared Album URL */}
          <div>
            <p className="mb-1.5 px-1 text-[12px] font-semibold text-[#8E8E93]">
              Googleフォト共有アルバムURL（任意）
            </p>
            <div className="overflow-hidden rounded-2xl bg-white">
              <input
                id="album-google-url"
                name="googlePhotosUrl"
                type="url"
                value={googlePhotosUrl}
                onChange={(e) => setGooglePhotosUrl(e.target.value)}
                placeholder="https://photos.app.goo.gl/..."
                className="w-full px-4 py-3 text-[14px] outline-none"
              />
            </div>
          </div>

          {/* Cross-Feature Links: Calendar Event & Finance Transaction */}
          <div>
            <p className="mb-1.5 px-1 text-[12px] font-semibold text-[#8E8E93]">
              予定・家計と連携（任意）
            </p>
            <div className="overflow-hidden rounded-2xl bg-white text-[14px]">
              <div className="flex items-center justify-between gap-2 px-4 py-2.5">
                <label htmlFor="album-link-event" className="shrink-0 text-[#8E8E93]">
                  予定
                </label>
                <select
                  id="album-link-event"
                  value={linkedEventId}
                  onChange={(e) => setLinkedEventId(e.target.value)}
                  className="min-w-0 flex-1 truncate rounded-lg bg-[#F2F2F7] px-2.5 py-1.5 text-right text-[13px] outline-none"
                >
                  <option value="">連携しない</option>
                  {sortedEventsForSelect.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.start_at.slice(0, 10)} {ev.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[#E5E5EA] px-4 py-2.5">
                <label htmlFor="album-link-tx" className="shrink-0 text-[#8E8E93]">
                  出費
                </label>
                <select
                  id="album-link-tx"
                  value={linkedTxId}
                  onChange={(e) => setLinkedTxId(e.target.value)}
                  className="min-w-0 flex-1 truncate rounded-lg bg-[#F2F2F7] px-2.5 py-1.5 text-right text-[13px] outline-none"
                >
                  <option value="">連携しない</option>
                  {sortedTxsForSelect.map((tx) => (
                    <option key={tx.id} value={tx.id}>
                      {tx.date} {tx.merchant_name || tx.category} ({formatCurrency(tx.amount)})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </form>
      </BottomSheet>
    );
  }

  return (
    <div className="space-y-4 px-4 pt-1 pb-8">
      {/* Top Action Bar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12px] text-[#8E8E93]">
          <span
            className={`h-2 w-2 rounded-full ${
              currentUser.google_connected ? 'bg-[#0F766E]' : 'bg-[#C7C7CC]'
            }`}
          />
          <span>
            {currentUser.google_connected ? 'Googleフォト連携可' : 'Google未連携'}
          </span>
        </div>

        <button
          type="button"
          onClick={openCreateSheet}
          className="inline-flex items-center gap-1 rounded-full bg-[#0F766E] px-3.5 py-1.5 text-[13px] font-semibold text-white transition active:scale-95"
        >
          <Plus className="h-4 w-4" />
          アルバム作成
        </button>
      </div>

      {/* 2-Column Album Shelf (Ienon-inspired) */}
      {albums.length === 0 ? (
        <div className="rounded-2xl bg-white px-5 py-12 text-center ring-1 ring-black/4">
          <Images className="mx-auto h-9 w-9 text-[#0F766E]/50" />
          <p className="mt-3 text-[15px] font-semibold text-[#1C1C1E]">
            ふたりのアルバムを作ろう
          </p>
          <p className="mt-1 text-[13px] leading-relaxed text-[#8E8E93]">
            Googleフォトの写真を取り込んだり、共有アルバムをカレンダーの予定・家計の出費と紐づけて整理できます
          </p>
          <button
            type="button"
            onClick={openCreateSheet}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#0F766E] px-4 py-2.5 text-[14px] font-semibold text-white"
          >
            <Plus className="h-4 w-4" />
            最初のアルバムを作成
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {albums.map((album, idx) => {
            const count = photoCountMap.get(album.id) ?? 0;
            const hasLink = Boolean(album.linked_event_id || album.linked_transaction_id);

            return (
              <button
                key={album.id}
                type="button"
                onClick={() => onSelectAlbum(album.id)}
                className="flex flex-col overflow-hidden rounded-2xl bg-white text-left ring-1 ring-black/5 transition active:scale-[0.98]"
              >
                <div className="relative aspect-[4/3] w-full bg-[#E8EFEF]">
                  {album.cover_photo_url ? (
                    <img
                      src={album.cover_photo_url}
                      alt={album.title}
                      loading={idx < 2 ? undefined : 'lazy'}
                      fetchPriority={idx === 0 ? 'high' : undefined}
                      className="block h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[#0F766E]/35">
                      <Images className="h-8 w-8" />
                    </div>
                  )}

                  <span className="absolute right-2 bottom-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white tabular-nums backdrop-blur-xs">
                    {count}枚
                  </span>
                </div>

                <div className="flex flex-1 flex-col justify-between p-3">
                  <p className="line-clamp-2 text-[14px] leading-snug font-semibold text-[#1C1C1E]">
                    {album.title}
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-1 text-[11px] text-[#8E8E93]">
                    <span className="tabular-nums">
                      {album.album_date ? formatShortDate(album.album_date) : '日付なし'}
                    </span>
                    <div className="flex items-center gap-1">
                      {hasLink && <Link2 className="h-3 w-3 text-[#0F766E]" />}
                      {album.google_photos_url && (
                        <ExternalLink className="h-3 w-3 text-[#3B6EA5]" />
                      )}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {renderEditorSheet()}
    </div>
  );
}
