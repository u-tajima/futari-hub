import { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Building2,
  CheckCircle2,
  CreditCard,
  Delete,
  ExternalLink,
  FileSpreadsheet,
  History,
  Mail,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  CSV_PRESETS,
  createSampleSmbcCsv,
  decodeCsvBuffer,
  extractCsvRows,
  parseCsvMatrix,
  reconcileCsvRows,
  type CsvColumnMapping,
  type CsvPresetId,
} from '../lib/csvReconcile';
import { addDays, formatCurrency, formatJapaneseDate, getTodayKey } from '../lib/date';
import { calculateSettlement } from '../lib/settlement';
import { useApp } from '../store/AppContext';
import type { PayerType, Transaction } from '../types/models';
import { BottomSheet } from './BottomSheet';

const CATEGORIES = ['食費', '日用品', '外食', '光熱費', '交通', '住居・家具', '未分類'];
const SPLIT_PRESETS = [
  { label: '50 : 50', ratio: 50 },
  { label: '100 : 0', ratio: 0 }, // 支払者が全額立替（相手100%負担）
  { label: '70 : 30', ratio: 70 },
  { label: '30 : 70', ratio: 30 },
];

export function FinanceView() {
  const {
    household,
    users,
    currentUser,
    partner,
    transactions,
    settlements,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    executeSettlement,
    applyCsvReconciliation,
    simulateEmailAutoIngest,
    recordSharedBalance,
    sendPartnerNotification,
  } = useApp();

  const [filterMode, setFilterMode] = useState<'all' | 'provisional' | 'unsettled'>('all');

  // Sheets
  const [quickInputOpen, setQuickInputOpen] = useState(false);
  const [settleSheetOpen, setSettleSheetOpen] = useState(false);
  const [csvSheetOpen, setCsvSheetOpen] = useState(false);
  const [balanceSheetOpen, setBalanceSheetOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);

  // Quick input states
  const [amountDigits, setAmountDigits] = useState('0');
  const [payerChoice, setPayerChoice] = useState<'me' | 'partner' | 'shared'>('me');
  const [category, setCategory] = useState('食費');
  const [merchantName, setMerchantName] = useState('');
  const [memo, setMemo] = useState('');
  const [txDate, setTxDate] = useState(getTodayKey());
  const [splitRatio, setSplitRatio] = useState(50);

  // Balance snapshot states
  const latestSnapshot = household?.shared_balance_snapshots[0] ?? null;
  const [balanceInput, setBalanceInput] = useState(
    latestSnapshot ? String(latestSnapshot.balance) : '',
  );
  const [balanceNote, setBalanceNote] = useState(latestSnapshot?.note ?? '');

  // Settlement sheet states
  const [settleNote, setSettleNote] = useState('');
  const [notifyOnSettle, setNotifyOnSettle] = useState(true);

  // CSV states
  const [csvPreset, setCsvPreset] = useState<CsvPresetId>('smbc');
  const [customMapping, setCustomMapping] = useState<CsvColumnMapping>({
    dateCol: 0,
    merchantCol: 1,
    amountCol: 2,
    hasHeader: true,
  });
  const [csvEncoding, setCsvEncoding] = useState<'UTF-8' | 'Shift-JIS' | null>(null);
  const [csvMatrix, setCsvMatrix] = useState<string[][]>([]);
  const [csvFileName, setCsvFileName] = useState('');

  const settlement = useMemo(
    () => calculateSettlement(transactions, currentUser, partner),
    [transactions, currentUser, partner],
  );

  const provisionalCount = useMemo(
    () => transactions.filter((t) => t.status === 'provisional').length,
    [transactions],
  );

  const filteredTransactions = useMemo(() => {
    const sorted = [...transactions].sort((a, b) => b.date.localeCompare(a.date));
    if (filterMode === 'provisional') return sorted.filter((t) => t.status === 'provisional');
    if (filterMode === 'unsettled') {
      return sorted.filter((t) => t.payer_type === 'user' && !t.is_settled);
    }
    return sorted;
  }, [transactions, filterMode]);

  const activeMapping = useMemo(() => {
    if (csvPreset === 'custom') return customMapping;
    return CSV_PRESETS.find((p) => p.id === csvPreset)?.mapping ?? customMapping;
  }, [csvPreset, customMapping]);

  const csvPreview = useMemo(() => {
    if (csvMatrix.length === 0) return [];
    const rows = extractCsvRows(csvMatrix, activeMapping, csvPreset);
    return reconcileCsvRows(rows, transactions);
  }, [csvMatrix, activeMapping, csvPreset, transactions]);

  const findUserName = (id: string | null) => {
    if (!id) return '共通口座';
    return users.find((u) => u.id === id)?.display_name ?? 'メンバー';
  };

  const handleKeypad = (key: string) => {
    setAmountDigits((prev) => {
      if (key === 'C') return '0';
      if (key === 'BS') return prev.length <= 1 ? '0' : prev.slice(0, -1);
      if (prev.length >= 7) return prev;
      if (prev === '0') return key === '00' ? '0' : key;
      return prev + key;
    });
  };

  const openQuickExpense = () => {
    setAmountDigits('0');
    setPayerChoice('me');
    setCategory('食費');
    setMerchantName('');
    setMemo('');
    setTxDate(getTodayKey());
    setSplitRatio(50);
    setQuickInputOpen(true);
  };

  const handleSubmitQuickExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(amountDigits);
    if (!Number.isFinite(amount) || amount <= 0) return;

    const payerType: PayerType = payerChoice === 'shared' ? 'shared_account' : 'user';
    const paidBy =
      payerChoice === 'shared'
        ? null
        : payerChoice === 'me'
          ? currentUser.id
          : partner?.id ?? currentUser.id;

    addTransaction({
      date: txDate,
      amount,
      merchant_name: merchantName.trim() || memo.trim() || category,
      category,
      memo: memo.trim() || null,
      payer_type: payerType,
      paid_by: paidBy,
      split_ratio_me: payerType === 'shared_account' ? 50 : splitRatio,
      is_settled: payerType === 'shared_account',
      source: 'manual',
      status: 'confirmed',
      import_hash: null,
    });
    setQuickInputOpen(false);
  };

  const handleCsvFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    const { text, encoding } = decodeCsvBuffer(buffer);
    setCsvEncoding(encoding);
    setCsvMatrix(parseCsvMatrix(text));
    setCsvFileName(file.name);
    e.target.value = '';
  };

  const handleLoadSampleCsv = () => {
    const today = getTodayKey();
    const text = createSampleSmbcCsv(today, addDays(today, -1), addDays(today, -2));
    setCsvPreset('smbc');
    setCsvEncoding('UTF-8');
    setCsvMatrix(parseCsvMatrix(text));
    setCsvFileName('sample_vpass_statement.csv');
  };

  const handleApplyCsv = () => {
    if (csvPreview.length === 0) return;
    applyCsvReconciliation(csvPreview);
    setCsvMatrix([]);
    setCsvFileName('');
    setCsvEncoding(null);
    setCsvSheetOpen(false);
  };

  const handleExecuteSettle = () => {
    if (settlement.unsettledTransactionIds.length === 0) return;
    executeSettlement({
      fromUserId: settlement.fromUser?.id ?? null,
      toUserId: settlement.toUser?.id ?? null,
      amount: settlement.amount,
      transactionIds: settlement.unsettledTransactionIds,
      note: settleNote,
    });
    if (notifyOnSettle && settlement.fromUser && settlement.toUser && settlement.amount > 0) {
      void sendPartnerNotification(
        `立替精算を完了しました（${settlement.fromUser.display_name} → ${settlement.toUser.display_name} ${formatCurrency(settlement.amount)}）`,
      );
    }
    setSettleNote('');
    setSettleSheetOpen(false);
  };

  const handleSaveBalance = (e: React.FormEvent) => {
    e.preventDefault();
    const value = Number(balanceInput.replace(/,/g, ''));
    if (!Number.isFinite(value) || value < 0) return;
    recordSharedBalance(value, balanceNote);
    setBalanceSheetOpen(false);
  };

  const matchCount = csvPreview.filter((i) => i.action === 'match').length;
  const newCount = csvPreview.filter((i) => i.action === 'new').length;
  const dupCount = csvPreview.filter((i) => i.action === 'duplicate').length;

  return (
    <div className="space-y-4 px-4 pt-3 pb-6">
      {/* A. Shared Account Shortcuts & Balance Memo */}
      <section className="rounded-3xl border border-stone-200/80 bg-white p-4 shadow-2xs">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-xs font-bold text-stone-500">共通口座・カード</span>
          <button
            type="button"
            onClick={() => {
              setBalanceInput(latestSnapshot ? String(latestSnapshot.balance) : '');
              setBalanceNote(latestSnapshot?.note ?? '');
              setBalanceSheetOpen(true);
            }}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:underline"
          >
            <Pencil className="h-3 w-3" />
            残高メモ
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {(household?.shared_account_links ?? []).map((link) => (
            <a
              key={link.id}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-2 rounded-2xl border border-stone-200/80 bg-stone-50/80 px-3 py-2.5 transition hover:border-emerald-700/40 active:scale-[0.98]"
            >
              <div className="flex min-w-0 items-center gap-2">
                {link.kind === 'bank' ? (
                  <Building2 className="h-4 w-4 shrink-0 text-[#1F4D3F]" />
                ) : (
                  <CreditCard className="h-4 w-4 shrink-0 text-[#3D527A]" />
                )}
                <span className="truncate text-xs font-bold text-stone-800">{link.label}</span>
              </div>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-stone-400" />
            </a>
          ))}
        </div>

        {latestSnapshot && (
          <div className="mt-2.5 flex items-center justify-between rounded-2xl bg-[#F4F8F6] px-3.5 py-2 text-xs">
            <span className="text-stone-500">
              {latestSnapshot.month.replace('-', '/')} 共通残高
              {latestSnapshot.note ? ` · ${latestSnapshot.note}` : ''}
            </span>
            <span className="font-bold tabular-nums text-stone-900">
              {formatCurrency(latestSnapshot.balance)}
            </span>
          </div>
        )}
      </section>

      {/* B. Settlement Summary Card */}
      <section className="rounded-3xl bg-[#1F4D3F] p-4 text-white shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-medium text-emerald-100/85">未精算の立替バランス</p>
            {settlement.amount > 0 && settlement.fromUser && settlement.toUser ? (
              <p className="mt-1 text-lg font-bold tracking-tight">
                {settlement.fromUser.display_name} → {settlement.toUser.display_name}{' '}
                <span className="tabular-nums">{formatCurrency(settlement.amount)}</span>
              </p>
            ) : (
              <p className="mt-1 text-lg font-bold">精算済み（差額 ¥0）</p>
            )}
            <p className="mt-1 text-[11px] text-emerald-100/75 tabular-nums">
              未精算 {settlement.unsettledCount}件 · 今月の共通支出{' '}
              {formatCurrency(settlement.sharedTotalThisMonth)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSettleSheetOpen(true)}
            className="inline-flex shrink-0 items-center gap-1 rounded-2xl bg-white/15 px-3 py-2 text-xs font-bold text-white backdrop-blur-xs transition hover:bg-white/25 active:scale-95"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            精算
          </button>
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={openQuickExpense}
            className="flex items-center justify-center gap-1.5 rounded-2xl bg-white py-2.5 text-xs font-bold text-[#1F4D3F] shadow-xs transition active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" />
            立替・現金を記録
          </button>
          <button
            type="button"
            onClick={() => setCsvSheetOpen(true)}
            className="flex items-center justify-center gap-1.5 rounded-2xl bg-emerald-950/35 py-2.5 text-xs font-bold text-white ring-1 ring-white/20 transition active:scale-[0.98]"
          >
            <FileSpreadsheet className="h-4 w-4" />
            CSV突合・確定
            {provisionalCount > 0 && (
              <span className="rounded-full bg-amber-400 px-1.5 py-0.2 text-[10px] font-extrabold text-stone-900">
                {provisionalCount}
              </span>
            )}
          </button>
        </div>
      </section>

      {/* Filter Pills + Transaction List */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-full bg-stone-200/75 p-0.5 text-[11px] font-bold">
            {(
              [
                { id: 'all', label: 'すべて' },
                { id: 'provisional', label: `仮計上 (${provisionalCount})` },
                { id: 'unsettled', label: `未精算 (${settlement.unsettledCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`rounded-full px-3 py-1 transition ${
                  filterMode === tab.id ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={simulateEmailAutoIngest}
            title="GASメール速報の仮計上をテスト受信"
            className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-600 active:scale-95"
          >
            <Mail className="h-3 w-3 text-amber-700" />
            速報テスト
          </button>
        </div>

        <div className="space-y-2">
          {filteredTransactions.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-stone-300/80 bg-white/70 py-8 text-center text-xs text-stone-400">
              該当する明細はありません
            </div>
          ) : (
            filteredTransactions.map((tx) => (
              <button
                key={tx.id}
                type="button"
                onClick={() => setEditingTx(tx)}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border border-stone-200/80 bg-white px-3.5 py-3 text-left shadow-2xs transition active:scale-[0.99]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {tx.status === 'provisional' && (
                      <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-800">
                        仮
                      </span>
                    )}
                    <span className="text-[11px] font-medium text-stone-400">
                      {formatJapaneseDate(tx.date)}
                    </span>
                    <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-stone-600">
                      {tx.category}
                    </span>
                    {tx.payer_type === 'user' && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          tx.is_settled
                            ? 'bg-stone-100 text-stone-400'
                            : 'bg-emerald-50 text-emerald-800'
                        }`}
                      >
                        {findUserName(tx.paid_by)}立替{tx.is_settled ? '済' : ''}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 truncate text-sm font-bold text-stone-900">
                    {tx.merchant_name || '店舗名未設定'}
                  </p>
                  {tx.memo && <p className="truncate text-[11px] text-stone-500">{tx.memo}</p>}
                </div>

                <div className="shrink-0 text-right">
                  <p className="text-base font-extrabold tabular-nums text-stone-900">
                    {formatCurrency(tx.amount)}
                  </p>
                  {tx.payer_type === 'user' && tx.split_ratio_me !== 50 && (
                    <p className="text-[10px] text-stone-400">
                      負担 {tx.split_ratio_me}:{100 - tx.split_ratio_me}
                    </p>
                  )}
                </div>
              </button>
            ))
          )}
        </div>
      </section>

      {/* SHEET 1: Quick Expense with Custom Keypad */}
      <BottomSheet
        open={quickInputOpen}
        onClose={() => setQuickInputOpen(false)}
        title="立替・現金を記録"
        subtitle="金額・支払者・カテゴリを3タップで入力"
        footer={
          <button
            type="submit"
            form="quick-expense-form"
            disabled={Number(amountDigits) <= 0}
            className="h-11 w-full rounded-xl bg-[#1F4D3F] text-sm font-bold text-white disabled:opacity-40"
          >
            {Number(amountDigits) > 0
              ? `${formatCurrency(Number(amountDigits))} を記録する`
              : '金額を入力してください'}
          </button>
        }
      >
        <form id="quick-expense-form" onSubmit={handleSubmitQuickExpense} className="space-y-4">
          {/* Amount Display */}
          <div className="rounded-2xl bg-white px-4 py-3 text-right ring-1 ring-stone-200">
            <p className="text-[11px] font-semibold text-stone-400">金額</p>
            <p className="text-3xl font-extrabold tracking-tight tabular-nums text-stone-900">
              ¥{Number(amountDigits).toLocaleString('ja-JP')}
            </p>
          </div>

          {/* Numeric Keypad */}
          <div className="grid grid-cols-3 gap-1.5">
            {['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', 'BS'].map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => handleKeypad(key)}
                className="flex h-11 items-center justify-center rounded-xl bg-white text-base font-bold text-stone-800 ring-1 ring-stone-200/90 transition active:scale-95 active:bg-stone-100"
              >
                {key === 'BS' ? <Delete className="h-4 w-4 text-stone-500" /> : key}
              </button>
            ))}
          </div>

          {/* Payer */}
          <div>
            <span className="block text-xs font-semibold text-stone-600">支払者</span>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'me', label: `${currentUser.display_name}立替` },
                  { id: 'partner', label: `${partner?.display_name ?? '相手'}立替` },
                  { id: 'shared', label: '共通口座' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPayerChoice(opt.id)}
                  className={`rounded-xl py-2 text-xs font-bold transition ${
                    payerChoice === opt.id
                      ? 'bg-[#1F4D3F] text-white'
                      : 'border border-stone-200 bg-white text-stone-600'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Split Ratio (only for personal advance) */}
          {payerChoice !== 'shared' && (
            <div className="rounded-2xl border border-stone-200/80 bg-white p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-stone-600">負担割合（支払者 : 相手）</span>
                <span className="font-bold tabular-nums text-[#1F4D3F]">
                  {splitRatio}% : {100 - splitRatio}%
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {SPLIT_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setSplitRatio(p.ratio)}
                    className={`rounded-lg py-1.5 text-[11px] font-bold ${
                      splitRatio === p.ratio
                        ? 'bg-emerald-50 text-[#1F4D3F] ring-1 ring-[#1F4D3F]'
                        : 'bg-stone-100 text-stone-600'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={splitRatio}
                onChange={(e) => setSplitRatio(Number(e.target.value))}
                className="mt-2.5 w-full accent-[#1F4D3F]"
              />
            </div>
          )}

          {/* Category */}
          <div>
            <span className="block text-xs font-semibold text-stone-600">カテゴリ</span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    category === cat
                      ? 'bg-[#1F4D3F] text-white'
                      : 'border border-stone-200 bg-white text-stone-600'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="tx-merchant" className="block text-xs font-semibold text-stone-600">
                店名・用途
              </label>
              <input
                id="tx-merchant"
                type="text"
                value={merchantName}
                onChange={(e) => setMerchantName(e.target.value)}
                placeholder="例: スーパー"
                className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#1F4D3F]"
              />
            </div>
            <div>
              <label htmlFor="tx-date" className="block text-xs font-semibold text-stone-600">
                日付
              </label>
              <input
                id="tx-date"
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#1F4D3F]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="tx-memo" className="block text-xs font-semibold text-stone-600">
              メモ（任意）
            </label>
            <input
              id="tx-memo"
              type="text"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="日用品まとめ買いなど"
              className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#1F4D3F]"
            />
          </div>
        </form>
      </BottomSheet>

      {/* SHEET 2: Edit Provisional / Confirmed Transaction */}
      <BottomSheet
        open={Boolean(editingTx)}
        onClose={() => setEditingTx(null)}
        title={editingTx?.status === 'provisional' ? '仮計上明細を編集' : '明細の詳細・編集'}
        subtitle={
          editingTx?.status === 'provisional'
            ? 'メモやカテゴリを入れておくとCSV確定時にも引き継がれます'
            : undefined
        }
        footer={
          editingTx && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  deleteTransaction(editingTx.id);
                  setEditingTx(null);
                }}
                aria-label="明細を削除"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-600"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              <button
                type="submit"
                form="tx-edit-form"
                className="h-11 flex-1 rounded-xl bg-[#1F4D3F] text-sm font-bold text-white"
              >
                変更を保存
              </button>
            </div>
          )
        }
      >
        {editingTx && (
          <form
            id="tx-edit-form"
            onSubmit={(e) => {
              e.preventDefault();
              updateTransaction(editingTx.id, {
                merchant_name: editingTx.merchant_name,
                category: editingTx.category,
                memo: editingTx.memo,
                status: editingTx.status,
              });
              setEditingTx(null);
            }}
            className="space-y-4"
          >
            <div className="flex items-center justify-between rounded-2xl bg-white p-3.5 ring-1 ring-stone-200">
              <div>
                <p className="text-xs text-stone-400">{formatJapaneseDate(editingTx.date)}</p>
                <p className="text-xl font-extrabold tabular-nums text-stone-900">
                  {formatCurrency(editingTx.amount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setEditingTx({
                    ...editingTx,
                    status: editingTx.status === 'provisional' ? 'confirmed' : 'provisional',
                  })
                }
                className={`rounded-full px-3 py-1 text-xs font-bold ${
                  editingTx.status === 'provisional'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {editingTx.status === 'provisional' ? '仮計上（タップで確定）' : '確定済み'}
              </button>
            </div>

            <div>
              <label htmlFor="edit-merchant" className="block text-xs font-semibold text-stone-600">
                店名
              </label>
              <input
                id="edit-merchant"
                type="text"
                value={editingTx.merchant_name ?? ''}
                onChange={(e) => setEditingTx({ ...editingTx, merchant_name: e.target.value })}
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
              />
            </div>

            <div>
              <span className="block text-xs font-semibold text-stone-600">カテゴリ</span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setEditingTx({ ...editingTx, category: cat })}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      editingTx.category === cat
                        ? 'bg-[#1F4D3F] text-white'
                        : 'border border-stone-200 bg-white text-stone-600'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="edit-memo" className="block text-xs font-semibold text-stone-600">
                メモ
              </label>
              <input
                id="edit-memo"
                type="text"
                value={editingTx.memo ?? ''}
                onChange={(e) => setEditingTx({ ...editingTx, memo: e.target.value })}
                className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
              />
            </div>
          </form>
        )}
      </BottomSheet>

      {/* SHEET 3: Settlement & History */}
      <BottomSheet
        open={settleSheetOpen}
        onClose={() => setSettleSheetOpen(false)}
        title="立替精算"
        subtitle="未精算の立替を一括で精算済みに更新します"
      >
        <div className="space-y-4">
          <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
            {settlement.amount > 0 && settlement.fromUser && settlement.toUser ? (
              <>
                <p className="text-xs font-semibold text-stone-500">精算額</p>
                <p className="mt-1 text-xl font-extrabold text-stone-900">
                  {settlement.fromUser.display_name} → {settlement.toUser.display_name}{' '}
                  <span className="text-[#1F4D3F] tabular-nums">
                    {formatCurrency(settlement.amount)}
                  </span>
                </p>
                <p className="mt-1 text-xs text-stone-500">
                  対象: 未精算の立替 {settlement.unsettledCount}件（{currentUser.display_name}{' '}
                  {formatCurrency(settlement.myPaidTotal)} / {partner?.display_name ?? '相手'}{' '}
                  {formatCurrency(settlement.partnerPaidTotal)}）
                </p>
              </>
            ) : (
              <p className="text-sm font-bold text-stone-700">
                現在、精算が必要な差額はありません
              </p>
            )}
          </div>

          {settlement.unsettledCount > 0 && (
            <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4">
              <input
                type="text"
                value={settleNote}
                onChange={(e) => setSettleNote(e.target.value)}
                placeholder="精算メモ（例: 12月分をPayPay送金）"
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm outline-none focus:border-[#1F4D3F]"
              />
              <label className="flex items-center gap-2 text-xs font-medium text-stone-700">
                <input
                  type="checkbox"
                  checked={notifyOnSettle}
                  onChange={(e) => setNotifyOnSettle(e.target.checked)}
                  className="h-4 w-4 accent-[#1F4D3F]"
                />
                精算完了をパートナーにLINE通知する
              </label>
              <button
                type="button"
                onClick={handleExecuteSettle}
                className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#1F4D3F] text-sm font-bold text-white"
              >
                <CheckCircle2 className="h-4 w-4" />
                一括で精算済みにする
              </button>
            </div>
          )}

          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-stone-500">
              <History className="h-3.5 w-3.5" />
              精算履歴
            </div>
            {settlements.length === 0 ? (
              <p className="text-xs text-stone-400">まだ精算履歴はありません</p>
            ) : (
              <ul className="space-y-2">
                {settlements.map((s) => (
                  <li
                    key={s.id}
                    className="flex items-center justify-between rounded-2xl bg-white px-3.5 py-2.5 text-xs ring-1 ring-stone-200/80"
                  >
                    <div>
                      <p className="font-bold text-stone-800">
                        {findUserName(s.from_user_id)} → {findUserName(s.to_user_id)}
                      </p>
                      <p className="text-[11px] text-stone-400">
                        {new Date(s.settled_at).toLocaleDateString('ja-JP')} · {s.transaction_count}件
                        {s.note ? ` · ${s.note}` : ''}
                      </p>
                    </div>
                    <span className="font-extrabold tabular-nums text-stone-900">
                      {formatCurrency(s.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </BottomSheet>

      {/* SHEET 4: CSV Upload & Reconciliation Preview */}
      <BottomSheet
        open={csvSheetOpen}
        onClose={() => setCsvSheetOpen(false)}
        title="確定明細CSVインポート"
        subtitle="仮計上データと自動突合（金額一致・±3日以内）"
        footer={
          csvPreview.length > 0 ? (
            <button
              type="button"
              onClick={handleApplyCsv}
              className="h-11 w-full rounded-xl bg-[#1F4D3F] text-sm font-bold text-white"
            >
              確定して反映（更新 {matchCount} / 新規 {newCount}）
            </button>
          ) : undefined
        }
      >
        <div className="space-y-4">
          {/* Preset Picker */}
          <div>
            <label htmlFor="csv-preset" className="block text-xs font-semibold text-stone-600">
              カード・銀行プリセット
            </label>
            <select
              id="csv-preset"
              value={csvPreset}
              onChange={(e) => setCsvPreset(e.target.value as CsvPresetId)}
              className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
            >
              {CSV_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}（{p.description}）
                </option>
              ))}
            </select>
          </div>

          {csvPreset === 'custom' && (
            <div className="grid grid-cols-3 gap-2 rounded-2xl bg-white p-3 ring-1 ring-stone-200">
              <div>
                <label className="block text-[11px] font-semibold text-stone-500">日付列(0〜)</label>
                <input
                  type="number"
                  min={0}
                  value={customMapping.dateCol}
                  onChange={(e) =>
                    setCustomMapping({ ...customMapping, dateCol: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-lg border border-stone-300 px-2 py-1 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-stone-500">店名列(0〜)</label>
                <input
                  type="number"
                  min={0}
                  value={customMapping.merchantCol}
                  onChange={(e) =>
                    setCustomMapping({ ...customMapping, merchantCol: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-lg border border-stone-300 px-2 py-1 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-stone-500">金額列(0〜)</label>
                <input
                  type="number"
                  min={0}
                  value={customMapping.amountCol}
                  onChange={(e) =>
                    setCustomMapping({ ...customMapping, amountCol: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-lg border border-stone-300 px-2 py-1 text-sm"
                />
              </div>
            </div>
          )}

          {/* File Upload + Sample CSV Trigger */}
          <div className="space-y-2">
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-stone-300 bg-white px-4 py-5 text-center transition hover:border-[#1F4D3F]">
              <Upload className="h-6 w-6 text-[#1F4D3F]" />
              <span className="mt-1.5 text-xs font-bold text-stone-800">
                CSVファイルを選択（Shift-JIS / UTF-8 自動判定）
              </span>
              {csvFileName && (
                <span className="mt-1 text-[11px] text-emerald-800">
                  読込済: {csvFileName} ({csvEncoding})
                </span>
              )}
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleCsvFileChange}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              onClick={handleLoadSampleCsv}
              className="w-full rounded-xl border border-stone-200 bg-white py-2 text-xs font-semibold text-stone-700 hover:border-emerald-700/40"
            >
              サンプル明細CSV（三井住友カード形式）で突合を試す
            </button>
          </div>

          {/* Preview Results */}
          {csvPreview.length > 0 && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-xl bg-emerald-50 py-2">
                  <p className="text-[10px] font-semibold text-emerald-700">仮計上を更新</p>
                  <p className="text-base font-extrabold text-emerald-900">{matchCount}件</p>
                </div>
                <div className="rounded-xl bg-sky-50 py-2">
                  <p className="text-[10px] font-semibold text-sky-700">新規登録</p>
                  <p className="text-base font-extrabold text-sky-900">{newCount}件</p>
                </div>
                <div className="rounded-xl bg-stone-100 py-2">
                  <p className="text-[10px] font-semibold text-stone-500">重複スキップ</p>
                  <p className="text-base font-extrabold text-stone-700">{dupCount}件</p>
                </div>
              </div>

              <ul className="space-y-2">
                {csvPreview.map((item) => (
                  <li
                    key={`${item.row.rowIndex}-${item.row.importHash}`}
                    className="rounded-2xl border border-stone-200 bg-white p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          item.action === 'match'
                            ? 'bg-emerald-100 text-emerald-800'
                            : item.action === 'new'
                              ? 'bg-sky-100 text-sky-800'
                              : 'bg-stone-200 text-stone-600'
                        }`}
                      >
                        {item.action === 'match'
                          ? '仮計上と一致・更新'
                          : item.action === 'new'
                            ? '新規確定'
                            : '重複スキップ'}
                      </span>
                      <span className="font-extrabold tabular-nums text-stone-900">
                        {formatCurrency(item.row.amount)}
                      </span>
                    </div>

                    <p className="mt-1.5 font-bold text-stone-900">{item.row.merchantName}</p>
                    <p className="text-[11px] text-stone-500">確定日: {item.row.date}</p>

                    {item.action === 'match' && item.matchedTransaction && (
                      <div className="mt-2 rounded-xl bg-emerald-50/70 px-2.5 py-1.5 text-[11px] text-emerald-900">
                        <p>
                          更新前: {item.matchedTransaction.merchant_name || '店名なし'}（
                          {item.matchedTransaction.date}）
                        </p>
                        <p className="text-emerald-700">
                          保持: カテゴリ「{item.matchedTransaction.category}」
                          {item.matchedTransaction.memo
                            ? ` / メモ「${item.matchedTransaction.memo}」`
                            : ''}
                        </p>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </BottomSheet>

      {/* SHEET 5: Shared Balance Memo */}
      <BottomSheet
        open={balanceSheetOpen}
        onClose={() => setBalanceSheetOpen(false)}
        title="共通口座残高を記録"
        subtitle="月1回の残高メモとして残せます"
        footer={
          <button
            type="submit"
            form="balance-memo-form"
            className="h-11 w-full rounded-xl bg-[#1F4D3F] text-sm font-bold text-white"
          >
            残高を保存
          </button>
        }
      >
        <form id="balance-memo-form" onSubmit={handleSaveBalance} className="space-y-4">
          <div>
            <label htmlFor="bal-amount" className="block text-xs font-semibold text-stone-600">
              現在の残高（円）
            </label>
            <input
              id="bal-amount"
              type="number"
              inputMode="numeric"
              value={balanceInput}
              onChange={(e) => setBalanceInput(e.target.value)}
              placeholder="350000"
              className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-base font-bold tabular-nums outline-none focus:border-[#1F4D3F]"
              required
            />
          </div>
          <div>
            <label htmlFor="bal-note" className="block text-xs font-semibold text-stone-600">
              メモ（任意）
            </label>
            <input
              id="bal-note"
              type="text"
              value={balanceNote}
              onChange={(e) => setBalanceNote(e.target.value)}
              placeholder="例: 家賃・カード引落後"
              className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#1F4D3F]"
            />
          </div>
        </form>
      </BottomSheet>
    </div>
  );
}
