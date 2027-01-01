import { branchProfits } from './branch-profit.util';

describe('branch profit and loss', () => {
  it('totals each branch from the books and lists its bills', () => {
    const ledgers = [{ id: 's', name: 'Service Income', group: 'Sales Accounts' }, { id: 'e', name: 'Travel', group: 'Indirect Expenses' }, { id: 'c', name: 'Cash', group: 'Cash-in-Hand' }] as any[];
    const voucher = (branch: string, date: string, ledgerId: string, debit: number, credit: number, cancelled = false) => ({ branch, date, cancelled, entries: [{ ledgerId, debit, credit }, { ledgerId: 'c', debit: credit, credit: debit }] }) as any;
    const bill = { id: '1', billNo: 'SB/1', kind: 'Service', date: '2026-12-10', branch: 'Main', customerName: 'Asha', status: 'Unpaid', paidAmount: 100, items: [{ description: 'PRP', sac: '999722', qty: 1, rate: 1000, discountPercent: 0, gstPercent: 18 }] };
    const [row, ...others] = branchProfits({
      ledgers,
      vouchers: [voucher('Main', '2026-12-10', 's', 0, 1000), voucher('Main', '2026-12-11', 'e', 1200, 0), voucher('Main', '2026-12-11', 'e', 50, 0, true), voucher('Main', '2026-11-30', 'e', 99, 0)],
      bills: [bill, { ...bill, id: '2', kind: 'Proforma' }] as any[],
      budgets: [{ branch: 'Main', month: '2026-12', amount: 5000, spent: 1200 }, { branch: 'Main', month: '2026-11', amount: 900, spent: 0 }] as any[],
    }, '2026-12-01', '2026-12-31');

    expect(others).toEqual([]);
    expect([row.income, row.expenses, row.profit, row.budget, row.spent, row.left]).toEqual([1000, 1200, -200, 5000, 1200, 3800]);
    expect(row.bills.map(b => [b.billNo, b.sales, b.gst, b.total, b.due])).toEqual([['SB/1', 1000, 180, 1180, 1080]]);
  });
});
