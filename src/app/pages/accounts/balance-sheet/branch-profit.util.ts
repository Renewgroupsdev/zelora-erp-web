import { Bill, BranchBudget, EXPENSE_GROUPS, INCOME_GROUPS, Ledger, Voucher, billDue, billTotals } from '../../../shared/models/accounts.model';

export interface BranchBill {
  id: string;
  billNo: string;
  date: string;
  customer: string;
  status: string;
  sales: number;
  gst: number;
  total: number;
  received: number;
  due: number;
}

export interface BranchProfit {
  branch: string;
  income: number;
  expenses: number;
  /** Negative = loss. */
  profit: number;
  budget: number;
  spent: number;
  left: number;
  bills: BranchBill[];
}

const NO_BRANCH = 'No branch';
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Each branch's income and expenses as posted in the books between two dates, its budgets of the months the range
 * touches, and its tax invoices. Expenses and budgets belong to a branch, so profit is not worked out per bill.
 */
export function branchProfits(data: { vouchers: Voucher[]; ledgers: Ledger[]; bills: Bill[]; budgets: BranchBudget[] }, from: string, to: string): BranchProfit[] {
  const branches = new Map<string, BranchProfit>();
  const of = (name: string) => {
    const branch = name || NO_BRANCH;
    let row = branches.get(branch);
    if (!row) branches.set(branch, row = { branch, income: 0, expenses: 0, profit: 0, budget: 0, spent: 0, left: 0, bills: [] });
    return row;
  };
  const groups = new Map(data.ledgers.map(l => [l.id, l.group]));

  for (const v of data.vouchers) {
    if (v.cancelled || v.date < from || v.date > to) continue;
    for (const e of v.entries) {
      const group = groups.get(e.ledgerId);
      if (!group) continue;
      if (INCOME_GROUPS.includes(group)) of(v.branch).income += e.credit - e.debit;
      else if (EXPENSE_GROUPS.includes(group)) of(v.branch).expenses += e.debit - e.credit;
    }
  }
  for (const b of data.budgets) {
    if (b.month < from.slice(0, 7) || b.month > to.slice(0, 7)) continue;
    const row = of(b.branch);
    row.budget += b.amount;
    row.spent += b.spent;
  }
  for (const b of data.bills) {
    if (b.kind !== 'Service' || b.status === 'Cancelled' || b.date < from || b.date > to) continue;
    const t = billTotals(b.items);
    of(b.branch).bills.push({
      id: b.id, billNo: b.billNo, date: b.date, customer: b.customerName, status: b.status,
      sales: round2(t.taxable), gst: round2(t.gst), total: t.grandTotal, received: b.paidAmount, due: round2(billDue(b)),
    });
  }

  return [...branches.values()]
    .map(r => ({
      ...r,
      income: round2(r.income), expenses: round2(r.expenses), profit: round2(r.income - r.expenses), left: round2(r.budget - r.spent),
      bills: r.bills.sort((a, b) => a.date.localeCompare(b.date) || a.billNo.localeCompare(b.billNo)),
    }))
    .sort((a, b) => a.branch.localeCompare(b.branch));
}
