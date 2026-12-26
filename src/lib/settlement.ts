import type { AppUser, Transaction } from '../types/models';

export interface SettlementSummary {
  fromUser: AppUser | null;
  toUser: AppUser | null;
  amount: number;
  unsettledCount: number;
  unsettledTransactionIds: string[];
  myPaidTotal: number;
  partnerPaidTotal: number;
  sharedTotalThisMonth: number;
}

/**
 * 未精算の立替（payer_type === 'user' && !is_settled）を集計し、
 * 「誰から誰へ いくら精算すれば0になるか」を算出する。
 *
 * split_ratio_me は「支払った本人(paid_by)の負担割合 (0..100)」として扱う。
 * 例: ハルトが 4,000円 支払い、負担割合 50% の場合、
 * パートナーの負担分 2,000円 が「パートナー -> ハルト」への債務となる。
 */
export function calculateSettlement(
  transactions: Transaction[],
  currentUser: AppUser,
  partner: AppUser | null,
): SettlementSummary {
  const now = new Date();
  const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  let sharedTotalThisMonth = 0;
  let myPaidTotal = 0;
  let partnerPaidTotal = 0;
  let netOwedToCurrentUser = 0; // 正なら partner -> currentUser、負なら currentUser -> partner
  const unsettledTransactionIds: string[] = [];

  for (const tx of transactions) {
    if (tx.date.startsWith(currentMonthPrefix)) {
      if (tx.payer_type === 'shared_account') {
        sharedTotalThisMonth += tx.amount;
      }
    }

    if (tx.payer_type !== 'user' || tx.is_settled || !tx.paid_by) {
      continue;
    }

    unsettledTransactionIds.push(tx.id);
    const payerShareRatio = Math.max(0, Math.min(100, tx.split_ratio_me)) / 100;
    const otherShareAmount = tx.amount * (1 - payerShareRatio);

    if (tx.paid_by === currentUser.id) {
      myPaidTotal += tx.amount;
      netOwedToCurrentUser += otherShareAmount;
    } else if (partner && tx.paid_by === partner.id) {
      partnerPaidTotal += tx.amount;
      netOwedToCurrentUser -= otherShareAmount;
    }
  }

  const rounded = Math.round(netOwedToCurrentUser);

  if (!partner || rounded === 0) {
    return {
      fromUser: null,
      toUser: null,
      amount: 0,
      unsettledCount: unsettledTransactionIds.length,
      unsettledTransactionIds,
      myPaidTotal,
      partnerPaidTotal,
      sharedTotalThisMonth,
    };
  }

  if (rounded > 0) {
    return {
      fromUser: partner,
      toUser: currentUser,
      amount: rounded,
      unsettledCount: unsettledTransactionIds.length,
      unsettledTransactionIds,
      myPaidTotal,
      partnerPaidTotal,
      sharedTotalThisMonth,
    };
  }

  return {
    fromUser: currentUser,
    toUser: partner,
    amount: Math.abs(rounded),
    unsettledCount: unsettledTransactionIds.length,
    unsettledTransactionIds,
    myPaidTotal,
    partnerPaidTotal,
    sharedTotalThisMonth,
  };
}
