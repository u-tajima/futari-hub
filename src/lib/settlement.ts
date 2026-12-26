import type { PartyId, SettlementTransfer, Transaction } from '../types/models';

export interface SettlementSummary {
  transfers: SettlementTransfer[];
  totalAmount: number;
  unsettledCount: number;
  unsettledTransactionIds: string[];
  sharedTotalThisMonth: number;
}

const PAIRS: [PartyId, PartyId][] = [
  ['house', 'husband'],
  ['house', 'wife'],
  ['wife', 'husband'],
];

/**
 * 夫・妻・家の3者間で未精算の立替（payer_party !== bearer_party && !is_settled）を集計する。
 * 例: 立替元=夫, 立替先=家, 3,600円 -> 家から夫へ 3,600円 の精算が必要。
 * 同一ペア間の逆方向立替は自動相殺する。
 */
export function calculateSettlement(transactions: Transaction[]): SettlementSummary {
  const now = new Date();
  const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  let sharedTotalThisMonth = 0;
  const unsettledTransactionIds: string[] = [];

  // net["from->to"] 形式で各ペアの純額を管理
  const pairNet = new Map<string, number>();

  for (const tx of transactions) {
    if (tx.date.startsWith(currentMonthPrefix) && tx.bearer_party === 'house') {
      sharedTotalThisMonth += tx.amount;
    }

    if (tx.is_settled || tx.payer_party === tx.bearer_party) {
      continue;
    }

    unsettledTransactionIds.push(tx.id);
    // 立替先(bearer) が 立替元(payer) へ支払う義務がある
    const debtor = tx.bearer_party;
    const creditor = tx.payer_party;

    for (const [a, b] of PAIRS) {
      const key = `${a}->${b}`;
      if (debtor === a && creditor === b) {
        pairNet.set(key, (pairNet.get(key) ?? 0) + tx.amount);
        break;
      }
      if (debtor === b && creditor === a) {
        pairNet.set(key, (pairNet.get(key) ?? 0) - tx.amount);
        break;
      }
    }
  }

  const transfers: SettlementTransfer[] = [];
  for (const [a, b] of PAIRS) {
    const net = Math.round(pairNet.get(`${a}->${b}`) ?? 0);
    if (net > 0) {
      transfers.push({ from: a, to: b, amount: net });
    } else if (net < 0) {
      transfers.push({ from: b, to: a, amount: Math.abs(net) });
    }
  }

  const totalAmount = transfers.reduce((sum, t) => sum + t.amount, 0);

  return {
    transfers,
    totalAmount,
    unsettledCount: unsettledTransactionIds.length,
    unsettledTransactionIds,
    sharedTotalThisMonth,
  };
}
