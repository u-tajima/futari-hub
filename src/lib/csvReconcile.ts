import type { Transaction } from '../types/models';
import { diffDays } from './date';

export type CsvPresetId = 'smbc' | 'jcb' | 'sbi' | 'custom';

export interface CsvColumnMapping {
  dateCol: number;
  merchantCol: number;
  amountCol: number;
  hasHeader: boolean;
}

export interface CsvPreset {
  id: CsvPresetId;
  label: string;
  description: string;
  mapping: CsvColumnMapping;
}

export const CSV_PRESETS: CsvPreset[] = [
  {
    id: 'smbc',
    label: '三井住友カード (Vpass)',
    description: '利用日 / ご利用店名 / ご利用金額',
    mapping: { dateCol: 0, merchantCol: 1, amountCol: 2, hasHeader: true },
  },
  {
    id: 'jcb',
    label: 'JCBカード (MyJCB)',
    description: 'ご利用日 / ご利用先など / ご利用金額',
    mapping: { dateCol: 1, merchantCol: 2, amountCol: 3, hasHeader: true },
  },
  {
    id: 'sbi',
    label: '住信SBIネット銀行',
    description: '日付 / 内容 / 出金金額(円)',
    mapping: { dateCol: 0, merchantCol: 1, amountCol: 2, hasHeader: true },
  },
  {
    id: 'custom',
    label: 'カスタム列指定',
    description: '任意のCSV列番号を指定して取込',
    mapping: { dateCol: 0, merchantCol: 1, amountCol: 2, hasHeader: true },
  },
];

export interface ParsedCsvRow {
  rowIndex: number;
  date: string; // YYYY-MM-DD
  merchantName: string;
  amount: number;
  importHash: string;
}

export type ReconcileAction = 'match' | 'new' | 'duplicate';

export interface ReconcilePreviewItem {
  row: ParsedCsvRow;
  action: ReconcileAction;
  matchedTransaction?: Transaction;
  dayDiff?: number;
}

/**
 * ArrayBuffer を UTF-8 -> Shift-JIS の順に自動判定して文字列へデコードする
 */
export function decodeCsvBuffer(buffer: ArrayBuffer): { text: string; encoding: 'UTF-8' | 'Shift-JIS' } {
  const bytes = new Uint8Array(buffer);
  // UTF-8 BOM除去
  const hasUtf8Bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const slice = hasUtf8Bom ? bytes.subarray(3) : bytes;

  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const text = decoder.decode(slice);
    return { text, encoding: 'UTF-8' };
  } catch {
    const decoder = new TextDecoder('shift_jis');
    const text = decoder.decode(bytes);
    return { text, encoding: 'Shift-JIS' };
  }
}

/**
 * RFC 4180 準拠の CSV パーサー
 */
export function parseCsvMatrix(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }

  return rows;
}

function normalizeDate(raw: string): string | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/(20\d{2})[\/年.-](\d{1,2})[\/月.-](\d{1,2})/);
  if (!match) return null;
  const y = match[1];
  const m = match[2].padStart(2, '0');
  const d = match[3].padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeAmount(raw: string): number | null {
  const cleaned = raw.replace(/[¥￥,円\s"]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

export function buildImportHash(date: string, amount: number, merchantName: string, presetId: CsvPresetId): string {
  const normMerchant = merchantName.trim().toLowerCase().replace(/\s+/g, ' ');
  return `csv:${presetId}:${date}:${amount}:${normMerchant}`;
}

export function extractCsvRows(
  matrix: string[][],
  mapping: CsvColumnMapping,
  presetId: CsvPresetId,
): ParsedCsvRow[] {
  const startRow = mapping.hasHeader ? 1 : 0;
  const parsed: ParsedCsvRow[] = [];

  for (let i = startRow; i < matrix.length; i++) {
    const cols = matrix[i];
    const dateRaw = cols[mapping.dateCol] ?? '';
    const merchantRaw = cols[mapping.merchantCol] ?? '';
    const amountRaw = cols[mapping.amountCol] ?? '';

    const date = normalizeDate(dateRaw);
    const amount = normalizeAmount(amountRaw);
    const merchantName = merchantRaw.trim();

    if (!date || !amount || !merchantName) continue;

    parsed.push({
      rowIndex: i + 1,
      date,
      merchantName,
      amount,
      importHash: buildImportHash(date, amount, merchantName, presetId),
    });
  }

  return parsed;
}

/**
 * 仕様 3.4 D の突合（マッチング）ロジック:
 * 1. 既に confirmed になっている同一 import_hash は duplicate（スキップ）
 * 2. DB内の status = 'provisional' から「金額完全一致」かつ「日付差 ±3日以内」を検索
 * 3. 複数候補がある場合は、日付が最も近い未マッチのレコードを優先
 * 4. マッチなしは new（新規 confirmed）
 */
export function reconcileCsvRows(
  rows: ParsedCsvRow[],
  existingTransactions: Transaction[],
): ReconcilePreviewItem[] {
  const confirmedHashes = new Set(
    existingTransactions
      .filter((t) => t.status === 'confirmed' && t.import_hash)
      .map((t) => t.import_hash as string),
  );

  const provisionalPool = existingTransactions.filter((t) => t.status === 'provisional');
  const claimedIds = new Set<string>();

  return rows.map((row) => {
    if (confirmedHashes.has(row.importHash)) {
      return { row, action: 'duplicate' as const };
    }

    let bestCandidate: Transaction | undefined;
    let bestAbsDiff = Number.POSITIVE_INFINITY;

    for (const candidate of provisionalPool) {
      if (claimedIds.has(candidate.id)) continue;
      if (candidate.amount !== row.amount) continue;

      const absDiff = Math.abs(diffDays(row.date, candidate.date));
      if (absDiff <= 3 && absDiff < bestAbsDiff) {
        bestAbsDiff = absDiff;
        bestCandidate = candidate;
      }
    }

    if (bestCandidate) {
      claimedIds.add(bestCandidate.id);
      return {
        row,
        action: 'match' as const,
        matchedTransaction: bestCandidate,
        dayDiff: diffDays(row.date, bestCandidate.date),
      };
    }

    return { row, action: 'new' as const };
  });
}

export function createSampleSmbcCsv(todayKey: string, minus1DayKey: string, minus2DayKey: string): string {
  return [
    'ご利用日,ご利用店名,ご利用金額',
    `${minus1DayKey.replace(/-/g, '/')},ライフ 駅前店,4280`,
    `${minus2DayKey.replace(/-/g, '/')},無印良品 ネットストア,6950`,
    `${todayKey.replace(/-/g, '/')},スターバックス コーヒー,1180`,
  ].join('\r\n');
}
