import { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ChevronRight,
  CreditCard,
  Delete,
  ExternalLink,
  FileSpreadsheet,
  Images,
  Mail,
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
import { openExternalLink } from '../lib/liff';
import { useApp } from '../store/AppContext';
import { PARTY_LABELS, type PartyId, type Transaction } from '../types/models';
import { BottomSheet } from './BottomSheet';

const CATEGORIES = ['食費', '日用品', '外食', '光熱費', '交通', '住居・家具', '未分類'];
const PARTIES: PartyId[] = ['husband', 'wife', 'house'];

export function FinanceView({ onOpenAlbum }: { onOpenAlbum?: (albumId?: string) => void }) {
  const {
    household,
    users,
    currentUser,
    transactions,
    settlements,
    albums,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    addAlbum,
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
  const [accountsSheetOpen, setAccountsSheetOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);

  // Quick input states (立替元 / 立替先: 夫・妻・家)
  const [amountDigits, setAmountDigits] = useState('0');
  const [payerParty, setPayerParty] = useState<PartyId>(currentUser.party_role);
  const [bearerParty, setBearerParty] = useState<PartyId>('house');
  const [category, setCategory] = useState('食費');
  const [merchantName, setMerchantName] = useState('');
  const [memo, setMemo] = useState('');
  const [txDate, setTxDate] = useState(getTodayKey());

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

  const settlement = useMemo(() => calculateSettlement(transactions), [transactions]);

  const provisionalCount = useMemo(
    () => transactions.filter((t) => t.status === 'provisional').length,
    [transactions],
  );

  const groupedTransactions = useMemo(() => {
    const sorted = [...transactions].sort((a, b) => b.date.localeCompare(a.date));
    const filtered =
      filterMode === 'provisional'
        ? sorted.filter((t) => t.status === 'provisional')
        : filterMode === 'unsettled'
          ? sorted.filter((t) => t.payer_party !== t.bearer_party && !t.is_settled)
          : sorted;

    const groups: { date: string; items: Transaction[] }[] = [];
    for (const tx of filtered) {
      const last = groups[groups.length - 1];
      if (last && last.date === tx.date) last.items.push(tx);
      else groups.push({ date: tx.date, items: [tx] });
    }
    return groups;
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

  const handleKeypad = (key: string) => {
    setAmountDigits((prev) => {
      if (key === 'BS') return prev.length <= 1 ? '0' : prev.slice(0, -1);
      if (prev.length >= 7) return prev;
      if (prev === '0') return key === '00' ? '0' : key;
      return prev + key;
    });
  };

  const openQuickExpense = () => {
    setAmountDigits('0');
    setPayerParty(currentUser.party_role);
    setBearerParty('house');
    setCategory('食費');
    setMerchantName('');
    setMemo('');
    setTxDate(getTodayKey());
    setQuickInputOpen(true);
  };

  const handleSubmitQuickExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(amountDigits);
    if (!Number.isFinite(amount) || amount <= 0) return;

    const isAdvance = payerParty !== bearerParty;
    const paidByUser =
      payerParty === 'house'
        ? null
        : users.find((u) => u.party_role === payerParty)?.id ?? currentUser.id;

    addTransaction({
      date: txDate,
      amount,
      merchant_name: merchantName.trim() || memo.trim() || category,
      category,
      memo: memo.trim() || null,
      payer_party: payerParty,
      bearer_party: bearerParty,
      payer_type: payerParty === 'house' ? 'shared_account' : 'user',
      paid_by: paidByUser,
      split_ratio_me: 50,
      is_settled: !isAdvance,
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
      transfers: settlement.transfers,
      amount: settlement.totalAmount,
      transactionIds: settlement.unsettledTransactionIds,
      note: settleNote,
    });
    if (notifyOnSettle && settlement.transfers.length > 0) {
      const detail = settlement.transfers
        .map((tr) => `${PARTY_LABELS[tr.from]}→${PARTY_LABELS[tr.to]} ${formatCurrency(tr.amount)}`)
        .join(' / ');
      void sendPartnerNotification(`立替精算を完了しました（${detail}）`);
    }
    setSettleNote('');
    setSettleSheetOpen(false);
  };

  const handleSaveBalance = (e: React.FormEvent) => {
    e.preventDefault();
    const value = Number(balanceInput.replace(/,/g, ''));
    if (!Number.isFinite(value) || value < 0) return;
    recordSharedBalance(value, balanceNote);
    setAccountsSheetOpen(false);
  };

  const formatPartyRelation = (tx: Transaction) => {
    if (tx.payer_party === tx.bearer_party) {
      return PARTY_LABELS[tx.payer_party];
    }
    const suffix = tx.is_settled ? ' (済)' : '';
    return `${PARTY_LABELS[tx.payer_party]}→${PARTY_LABELS[tx.bearer_party]}${suffix}`;
  };

  const matchCount = csvPreview.filter((i) => i.action === 'match').length;
  const newCount = csvPreview.filter((i) => i.action === 'new').length;
  const dupCount = csvPreview.filter((i) => i.action === 'duplicate').length;

  return (
    <div className="space-y-5 px-4 pt-1 pb-8">
      {/* Clean Hero Summary Card (夫・妻・家 3-party settlement) */}
      <section className="overflow-hidden rounded-2xl bg-white">
        <div className="px-4 pt-4 pb-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-medium text-[#8E8E93]">未精算の立替</p>
              {settlement.transfers.length === 0 ? (
                <p className="mt-1 text-[22px] font-bold text-[#1C1C1E]">精算済み</p>
              ) : (
                <div className="mt-1.5 space-y-1">
                  {settlement.transfers.map((tr) => (
                    <div
                      key={`${tr.from}-${tr.to}`}
                      className="flex items-baseline gap-2.5"
                    >
                      <span className="text-[14px] font-medium text-[#636366]">
                        {PARTY_LABELS[tr.from]} → {PARTY_LABELS[tr.to]}
                      </span>
                      <span className="text-[22px] leading-tight font-bold tracking-tight tabular-nums text-[#1C1C1E]">
                        {formatCurrency(tr.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSettleSheetOpen(true)}
              className="shrink-0 rounded-full bg-[#F2F2F7] px-3.5 py-1.5 text-[13px] font-semibold text-[#1C1C1E] transition active:scale-95"
            >
              精算
            </button>
          </div>

          <p className="mt-2 text-[12px] text-[#8E8E93] tabular-nums">
            今月の家計支出 {formatCurrency(settlement.sharedTotalThisMonth)}
            {latestSnapshot ? ` · 口座残高 ${formatCurrency(latestSnapshot.balance)}` : ''}
          </p>
        </div>

        {/* 3-column Clean Action Strip */}
        <div className="grid grid-cols-3 border-t border-[#E5E5EA] text-[12px] font-medium">
          <button
            type="button"
            onClick={openQuickExpense}
            className="flex flex-col items-center justify-center gap-1 py-3 text-[#0F766E] transition active:bg-[#F2F2F7]"
          >
            <Plus className="h-[18px] w-[18px]" />
            <span>立替を記録</span>
          </button>

          <button
            type="button"
            onClick={() => setCsvSheetOpen(true)}
            className="relative flex flex-col items-center justify-center gap-1 border-x border-[#E5E5EA] py-3 text-[#1C1C1E] transition active:bg-[#F2F2F7]"
          >
            <FileSpreadsheet className="h-[18px] w-[18px] text-[#3C3C43]" />
            <span className="inline-flex items-center gap-1">
              CSV突合
              {provisionalCount > 0 && (
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#C68B2C]" />
              )}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setBalanceInput(latestSnapshot ? String(latestSnapshot.balance) : '');
              setBalanceNote(latestSnapshot?.note ?? '');
              setAccountsSheetOpen(true);
            }}
            className="flex flex-col items-center justify-center gap-1 py-3 text-[#1C1C1E] transition active:bg-[#F2F2F7]"
          >
            <Building2 className="h-[18px] w-[18px] text-[#3C3C43]" />
            <span>共通口座</span>
          </button>
        </div>
      </section>

      {/* Segmented Filter */}
      <div className="grid grid-cols-3 rounded-xl bg-black/6 p-0.5 text-[12px] font-medium">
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
            className={`rounded-[9px] py-1.5 transition ${
              filterMode === tab.id
                ? 'bg-white font-semibold text-[#1C1C1E] shadow-2xs'
                : 'text-[#8E8E93]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Date-grouped Statement List */}
      {groupedTransactions.length === 0 ? (
        <div className="rounded-2xl bg-white px-4 py-8 text-center text-[14px] text-[#8E8E93]">
          該当する明細はありません
        </div>
      ) : (
        <div className="space-y-4">
          {groupedTransactions.map((group) => (
            <section key={group.date}>
              <h3 className="mb-1.5 px-1 text-[12px] font-semibold text-[#8E8E93]">
                {formatJapaneseDate(group.date)}
              </h3>
              <div className="overflow-hidden rounded-2xl bg-white">
                {group.items.map((tx, idx) => (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => setEditingTx(tx)}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition active:bg-[#F2F2F7] ${
                      idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {tx.status === 'provisional' && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#B45309]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#D97706]" />
                            仮
                          </span>
                        )}
                        <p className="truncate text-[15px] font-medium text-[#1C1C1E]">
                          {tx.merchant_name || '店舗名未設定'}
                        </p>
                      </div>
                      <p className="mt-0.5 truncate text-[12px] text-[#8E8E93]">
                        {tx.category} · {formatPartyRelation(tx)}
                        {tx.memo ? ` · ${tx.memo}` : ''}
                      </p>
                    </div>

                    <p className="shrink-0 text-[15px] font-semibold tabular-nums text-[#1C1C1E]">
                      {formatCurrency(tx.amount)}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* SHEET 1: Quick Expense (立替元 / 立替先: 夫・妻・家) */}
      <BottomSheet
        open={quickInputOpen}
        onClose={() => setQuickInputOpen(false)}
        title="立替・支出を記録"
        footer={
          <button
            type="submit"
            form="quick-expense-form"
            disabled={Number(amountDigits) <= 0}
            className="h-11 w-full rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white disabled:opacity-35"
          >
            {Number(amountDigits) > 0
              ? `${formatCurrency(Number(amountDigits))} を記録`
              : '金額を入力'}
          </button>
        }
      >
        <form id="quick-expense-form" onSubmit={handleSubmitQuickExpense} className="space-y-4">
          <div className="rounded-2xl bg-white px-4 py-3 text-right">
            <p className="text-[32px] leading-tight font-bold tracking-tight tabular-nums text-[#1C1C1E]">
              ¥{Number(amountDigits).toLocaleString('ja-JP')}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', 'BS'].map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => handleKeypad(key)}
                className="flex h-11 items-center justify-center rounded-xl bg-white text-[17px] font-medium text-[#1C1C1E] transition active:bg-[#E5E5EA]"
              >
                {key === 'BS' ? <Delete className="h-5 w-5 text-[#8E8E93]" /> : key}
              </button>
            ))}
          </div>

          {/* 立替元 / 立替先 (夫 / 妻 / 家) */}
          <div className="space-y-3 rounded-2xl bg-white p-3.5">
            <div>
              <p className="mb-1.5 text-[12px] font-medium text-[#8E8E93]">
                立替元（払った）
              </p>
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#F2F2F7] p-0.5 text-[14px]">
                {PARTIES.map((p) => (
                  <button
                    key={`payer-${p}`}
                    type="button"
                    onClick={() => setPayerParty(p)}
                    className={`rounded-[9px] py-1.5 transition ${
                      payerParty === p
                        ? 'bg-white font-semibold text-[#1C1C1E] shadow-2xs'
                        : 'text-[#8E8E93]'
                    }`}
                  >
                    {PARTY_LABELS[p]}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-[12px] font-medium text-[#8E8E93]">
                立替先（本来の負担）
              </p>
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#F2F2F7] p-0.5 text-[14px]">
                {PARTIES.map((p) => (
                  <button
                    key={`bearer-${p}`}
                    type="button"
                    onClick={() => setBearerParty(p)}
                    className={`rounded-[9px] py-1.5 transition ${
                      bearerParty === p
                        ? 'bg-white font-semibold text-[#1C1C1E] shadow-2xs'
                        : 'text-[#8E8E93]'
                    }`}
                  >
                    {PARTY_LABELS[p]}
                  </button>
                ))}
              </div>
            </div>

            <p className="text-right text-[12px] text-[#0F766E]">
              {payerParty === bearerParty
                ? `${PARTY_LABELS[payerParty]}の通常支出（精算なし）`
                : `精算: ${PARTY_LABELS[bearerParty]} → ${PARTY_LABELS[payerParty]}`}
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-full px-3 py-1.5 text-[12px] font-medium transition ${
                  category === cat ? 'bg-[#0F766E] text-white' : 'bg-white text-[#3C3C43]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="overflow-hidden rounded-2xl bg-white">
            <input
              id="tx-merchant"
              name="merchant"
              type="text"
              value={merchantName}
              onChange={(e) => setMerchantName(e.target.value)}
              placeholder="店名・用途"
              className="w-full px-4 py-3 text-[14px] outline-none"
            />
            <div className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-2.5 text-[14px]">
              <label htmlFor="tx-date" className="text-[#8E8E93]">
                日付
              </label>
              <input
                id="tx-date"
                name="txDate"
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[14px] outline-none"
              />
            </div>
            <input
              id="tx-memo"
              name="memo"
              type="text"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="メモ（任意）"
              className="w-full border-t border-[#E5E5EA] px-4 py-3 text-[14px] outline-none"
            />
          </div>
        </form>
      </BottomSheet>

      {/* SHEET 2: Shared Accounts & Monthly Balance Memo */}
      <BottomSheet
        open={accountsSheetOpen}
        onClose={() => setAccountsSheetOpen(false)}
        title="共通口座・残高メモ"
        footer={
          <button
            type="submit"
            form="balance-memo-form"
            className="h-11 w-full rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white"
          >
            残高メモを保存
          </button>
        }
      >
        <div className="space-y-4">
          <div className="overflow-hidden rounded-2xl bg-white">
            {(household?.shared_account_links ?? []).map((link, idx) => (
              <a
                key={link.id}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.preventDefault();
                  openExternalLink(link.url);
                }}
                className={`flex items-center justify-between px-4 py-3.5 transition active:bg-[#F2F2F7] ${
                  idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                }`}
              >
                <div className="flex items-center gap-3">
                  {link.kind === 'bank' ? (
                    <Building2 className="h-5 w-5 text-[#0F766E]" />
                  ) : (
                    <CreditCard className="h-5 w-5 text-[#3B6EA5]" />
                  )}
                  <div>
                    <p className="text-[15px] font-medium text-[#1C1C1E]">{link.label}</p>
                    <p className="text-[12px] text-[#8E8E93]">{link.institution}</p>
                  </div>
                </div>
                <ExternalLink className="h-4 w-4 text-[#C7C7CC]" />
              </a>
            ))}
          </div>

          <form id="balance-memo-form" onSubmit={handleSaveBalance} className="space-y-2">
            <p className="px-1 text-[12px] font-semibold text-[#8E8E93]">今月の共通口座残高</p>
            <div className="overflow-hidden rounded-2xl bg-white">
              <div className="flex items-center justify-between px-4 py-3">
                <label htmlFor="bal-amount" className="text-[14px] text-[#8E8E93]">
                  残高（円）
                </label>
                <input
                  id="bal-amount"
                  name="balanceAmount"
                  type="number"
                  inputMode="numeric"
                  value={balanceInput}
                  onChange={(e) => setBalanceInput(e.target.value)}
                  placeholder="350000"
                  className="w-36 text-right text-[16px] font-semibold tabular-nums outline-none"
                  required
                />
              </div>
              <input
                id="bal-note"
                name="balanceNote"
                type="text"
                value={balanceNote}
                onChange={(e) => setBalanceNote(e.target.value)}
                placeholder="メモ（例: 家賃・光熱費引落後）"
                className="w-full border-t border-[#E5E5EA] px-4 py-3 text-[14px] outline-none"
              />
            </div>
          </form>
        </div>
      </BottomSheet>

      {/* SHEET 3: Edit Transaction */}
      <BottomSheet
        open={Boolean(editingTx)}
        onClose={() => setEditingTx(null)}
        title={editingTx?.status === 'provisional' ? '仮計上明細' : '明細の編集'}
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
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-[#D9534F]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              <button
                type="submit"
                form="tx-edit-form"
                className="h-11 flex-1 rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white"
              >
                保存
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
                payer_party: editingTx.payer_party,
                bearer_party: editingTx.bearer_party,
                is_settled:
                  editingTx.payer_party === editingTx.bearer_party ? true : editingTx.is_settled,
              });
              setEditingTx(null);
            }}
            className="space-y-4"
          >
            <div className="flex items-center justify-between rounded-2xl bg-white px-4 py-3.5">
              <div>
                <p className="text-[12px] text-[#8E8E93]">{formatJapaneseDate(editingTx.date)}</p>
                <p className="text-[22px] font-bold tabular-nums text-[#1C1C1E]">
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
                className={`rounded-full px-3 py-1 text-[12px] font-semibold ${
                  editingTx.status === 'provisional'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-[#F2F2F7] text-[#3C3C43]'
                }`}
              >
                {editingTx.status === 'provisional' ? '仮計上' : '確定済み'}
              </button>
            </div>

            <div className="space-y-3 rounded-2xl bg-white p-3.5">
              <div>
                <p className="mb-1 text-[12px] text-[#8E8E93]">立替元（払った）</p>
                <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#F2F2F7] p-0.5 text-[13px]">
                  {PARTIES.map((p) => (
                    <button
                      key={`edit-payer-${p}`}
                      type="button"
                      onClick={() => setEditingTx({ ...editingTx, payer_party: p })}
                      className={`rounded-[9px] py-1.5 ${
                        editingTx.payer_party === p
                          ? 'bg-white font-semibold text-[#1C1C1E] shadow-2xs'
                          : 'text-[#8E8E93]'
                      }`}
                    >
                      {PARTY_LABELS[p]}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-1 text-[12px] text-[#8E8E93]">立替先（本来の負担）</p>
                <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#F2F2F7] p-0.5 text-[13px]">
                  {PARTIES.map((p) => (
                    <button
                      key={`edit-bearer-${p}`}
                      type="button"
                      onClick={() => setEditingTx({ ...editingTx, bearer_party: p })}
                      className={`rounded-[9px] py-1.5 ${
                        editingTx.bearer_party === p
                          ? 'bg-white font-semibold text-[#1C1C1E] shadow-2xs'
                          : 'text-[#8E8E93]'
                      }`}
                    >
                      {PARTY_LABELS[p]}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl bg-white">
              <input
                id="edit-merchant"
                name="editMerchant"
                type="text"
                value={editingTx.merchant_name ?? ''}
                onChange={(e) => setEditingTx({ ...editingTx, merchant_name: e.target.value })}
                placeholder="店名"
                className="w-full px-4 py-3 text-[15px] outline-none"
              />
              <input
                id="edit-memo"
                name="editMemo"
                type="text"
                value={editingTx.memo ?? ''}
                onChange={(e) => setEditingTx({ ...editingTx, memo: e.target.value })}
                placeholder="メモ"
                className="w-full border-t border-[#E5E5EA] px-4 py-3 text-[14px] outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setEditingTx({ ...editingTx, category: cat })}
                  className={`rounded-full px-3 py-1.5 text-[12px] font-medium ${
                    editingTx.category === cat ? 'bg-[#0F766E] text-white' : 'bg-white text-[#3C3C43]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {/* Linked Albums (Cross-feature integration) */}
            {onOpenAlbum && (
              <div className="space-y-1.5">
                <p className="px-1 text-[12px] font-semibold text-[#8E8E93]">関連アルバム</p>
                <div className="overflow-hidden rounded-2xl bg-white">
                  {albums
                    .filter((a) => a.linked_transaction_id === editingTx.id)
                    .map((alb, idx) => (
                      <button
                        key={alb.id}
                        type="button"
                        onClick={() => {
                          setEditingTx(null);
                          onOpenAlbum(alb.id);
                        }}
                        className={`flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition active:bg-[#F2F2F7] ${
                          idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Images className="h-4 w-4 shrink-0 text-[#0F766E]" />
                          <span className="truncate text-[14px] font-medium text-[#1C1C1E]">
                            {alb.title}
                          </span>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-[#C7C7CC]" />
                      </button>
                    ))}
                  <button
                    type="button"
                    onClick={() => {
                      const created = addAlbum({
                        title: editingTx.merchant_name || editingTx.category,
                        album_date: editingTx.date,
                        linked_transaction_id: editingTx.id,
                      });
                      setEditingTx(null);
                      if (created) onOpenAlbum(created.id);
                    }}
                    className={`flex w-full items-center gap-2 px-4 py-3 text-[13px] font-semibold text-[#0F766E] transition active:bg-[#F2F2F7] ${
                      albums.some((a) => a.linked_transaction_id === editingTx.id)
                        ? 'border-t border-[#E5E5EA]'
                        : ''
                    }`}
                  >
                    <Plus className="h-4 w-4" />
                    この出費のアルバムを作成
                  </button>
                </div>
              </div>
            )}
          </form>
        )}
      </BottomSheet>

      {/* SHEET 4: Settlement */}
      <BottomSheet
        open={settleSheetOpen}
        onClose={() => setSettleSheetOpen(false)}
        title="立替精算"
      >
        <div className="space-y-4">
          <div className="rounded-2xl bg-white p-4">
            {settlement.transfers.length === 0 ? (
              <p className="text-[15px] font-medium text-[#1C1C1E]">未精算の立替はありません</p>
            ) : (
              <div className="space-y-2">
                {settlement.transfers.map((tr) => (
                  <div
                    key={`${tr.from}-${tr.to}`}
                    className="flex items-baseline justify-between"
                  >
                    <span className="text-[15px] text-[#636366]">
                      {PARTY_LABELS[tr.from]} → {PARTY_LABELS[tr.to]}
                    </span>
                    <span className="text-[22px] font-bold tabular-nums text-[#1C1C1E]">
                      {formatCurrency(tr.amount)}
                    </span>
                  </div>
                ))}
                <p className="pt-1 text-[12px] text-[#8E8E93]">
                  対象: 未精算の立替 {settlement.unsettledCount}件
                </p>
              </div>
            )}
          </div>

          {settlement.unsettledCount > 0 && (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-2xl bg-white">
                <input
                  id="settle-note"
                  name="settleNote"
                  type="text"
                  value={settleNote}
                  onChange={(e) => setSettleNote(e.target.value)}
                  placeholder="メモ（例: 12月分精算）"
                  className="w-full px-4 py-3 text-[14px] outline-none"
                />
                <label
                  htmlFor="settle-notify"
                  className="flex items-center justify-between border-t border-[#E5E5EA] px-4 py-3 text-[14px]"
                >
                  <span>完了をLINE通知する</span>
                  <input
                    id="settle-notify"
                    name="notifyOnSettle"
                    type="checkbox"
                    checked={notifyOnSettle}
                    onChange={(e) => setNotifyOnSettle(e.target.checked)}
                    className="h-4 w-4 accent-[#0F766E]"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={handleExecuteSettle}
                className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white"
              >
                <CheckCircle2 className="h-4 w-4" />
                一括で精算済みにする
              </button>
            </div>
          )}

          {settlements.length > 0 && (
            <div>
              <p className="mb-1.5 px-1 text-[12px] font-semibold text-[#8E8E93]">精算履歴</p>
              <div className="overflow-hidden rounded-2xl bg-white">
                {settlements.map((s, idx) => (
                  <div
                    key={s.id}
                    className={`flex items-center justify-between gap-2 px-4 py-3 ${
                      idx > 0 ? 'border-t border-[#E5E5EA]' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[14px] font-medium text-[#1C1C1E]">
                        {s.transfers.length > 0
                          ? s.transfers
                              .map((tr) => `${PARTY_LABELS[tr.from]}→${PARTY_LABELS[tr.to]}`)
                              .join(' / ')
                          : '立替精算'}
                      </p>
                      <p className="text-[12px] text-[#8E8E93]">
                        {new Date(s.settled_at).toLocaleDateString('ja-JP')} · {s.transaction_count}件
                      </p>
                    </div>
                    <span className="shrink-0 text-[15px] font-semibold tabular-nums text-[#1C1C1E]">
                      {formatCurrency(s.amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </BottomSheet>

      {/* SHEET 5: CSV Reconciliation */}
      <BottomSheet
        open={csvSheetOpen}
        onClose={() => setCsvSheetOpen(false)}
        title="CSV突合・確定"
        subtitle="仮計上と自動照合（金額一致・±3日以内）"
        footer={
          csvPreview.length > 0 ? (
            <button
              type="button"
              onClick={handleApplyCsv}
              className="h-11 w-full rounded-xl bg-[#0F766E] text-[15px] font-semibold text-white"
            >
              確定して反映（更新 {matchCount} / 新規 {newCount}）
            </button>
          ) : undefined
        }
      >
        <div className="space-y-4">
          <div className="overflow-hidden rounded-2xl bg-white">
            <div className="flex items-center justify-between px-4 py-3 text-[14px]">
              <label htmlFor="csv-preset" className="text-[#8E8E93]">
                形式
              </label>
              <select
                id="csv-preset"
                name="csvPreset"
                value={csvPreset}
                onChange={(e) => setCsvPreset(e.target.value as CsvPresetId)}
                className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[13px] outline-none"
              >
                {CSV_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            {csvPreset === 'custom' && (
              <div className="grid grid-cols-3 gap-2 border-t border-[#E5E5EA] px-4 py-3">
                <div>
                  <label htmlFor="col-date" className="block text-[11px] text-[#8E8E93]">
                    日付列
                  </label>
                  <input
                    id="col-date"
                    name="dateCol"
                    type="number"
                    min={0}
                    value={customMapping.dateCol}
                    onChange={(e) =>
                      setCustomMapping({ ...customMapping, dateCol: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-lg bg-[#F2F2F7] px-2 py-1 text-[13px]"
                  />
                </div>
                <div>
                  <label htmlFor="col-merchant" className="block text-[11px] text-[#8E8E93]">
                    店名列
                  </label>
                  <input
                    id="col-merchant"
                    name="merchantCol"
                    type="number"
                    min={0}
                    value={customMapping.merchantCol}
                    onChange={(e) =>
                      setCustomMapping({ ...customMapping, merchantCol: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-lg bg-[#F2F2F7] px-2 py-1 text-[13px]"
                  />
                </div>
                <div>
                  <label htmlFor="col-amount" className="block text-[11px] text-[#8E8E93]">
                    金額列
                  </label>
                  <input
                    id="col-amount"
                    name="amountCol"
                    type="number"
                    min={0}
                    value={customMapping.amountCol}
                    onChange={(e) =>
                      setCustomMapping({ ...customMapping, amountCol: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-lg bg-[#F2F2F7] px-2 py-1 text-[13px]"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <label
              htmlFor="csv-file-input"
              className="flex cursor-pointer flex-col items-center justify-center rounded-2xl bg-white px-4 py-6 text-center transition active:bg-[#F2F2F7]"
            >
              <Upload className="h-5 w-5 text-[#0F766E]" />
              <span className="mt-1.5 text-[14px] font-medium text-[#1C1C1E]">
                CSVファイルを選択
              </span>
              <span className="mt-0.5 text-[12px] text-[#8E8E93]">
                {csvFileName ? `${csvFileName} (${csvEncoding})` : 'Shift-JIS / UTF-8 自動判定'}
              </span>
              <input
                id="csv-file-input"
                name="csvFile"
                type="file"
                accept=".csv,text/csv"
                onChange={handleCsvFileChange}
                className="sr-only"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleLoadSampleCsv}
                className="rounded-xl bg-white py-2.5 text-[12px] font-medium text-[#0F766E]"
              >
                サンプルCSVで試す
              </button>
              <button
                type="button"
                onClick={simulateEmailAutoIngest}
                className="inline-flex items-center justify-center gap-1 rounded-xl bg-white py-2.5 text-[12px] font-medium text-[#3C3C43]"
              >
                <Mail className="h-3.5 w-3.5 text-[#8E8E93]" />
                速報メールテスト
              </button>
            </div>
          </div>

          {csvPreview.length > 0 && (
            <div className="space-y-2">
              <p className="px-1 text-[12px] text-[#8E8E93]">
                一致更新 {matchCount}件 · 新規 {newCount}件 · 重複スキップ {dupCount}件
              </p>

              <div className="overflow-hidden rounded-2xl bg-white">
                {csvPreview.map((item, idx) => (
                  <div
                    key={`${item.row.rowIndex}-${item.row.importHash}`}
                    className={`px-4 py-3 ${idx > 0 ? 'border-t border-[#E5E5EA]' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[14px] font-medium text-[#1C1C1E]">
                        {item.row.merchantName}
                      </p>
                      <span className="shrink-0 text-[14px] font-semibold tabular-nums text-[#1C1C1E]">
                        {formatCurrency(item.row.amount)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[12px]">
                      <span className="text-[#8E8E93]">{item.row.date}</span>
                      <span
                        className={
                          item.action === 'match'
                            ? 'font-medium text-[#0F766E]'
                            : item.action === 'new'
                              ? 'font-medium text-[#3B6EA5]'
                              : 'text-[#8E8E93]'
                        }
                      >
                        {item.action === 'match'
                          ? '仮計上を更新（メモ保持）'
                          : item.action === 'new'
                            ? '新規確定'
                            : '重複スキップ'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </BottomSheet>
    </div>
  );
}
