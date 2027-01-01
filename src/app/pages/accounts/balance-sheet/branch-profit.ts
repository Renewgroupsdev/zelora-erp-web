import { Component, computed, inject, input } from '@angular/core';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { ActivatedRoute, Router } from '@angular/router';
import { AccountsService } from '../../../shared/common-services/accounts.service';
import { downloadExcel, escapeHtml, printDocument } from '../../../shared/utils/export.util';
import { displayDate, inr } from '../../../shared/utils/format.util';
import { BillView } from '../bills/bill-view/bill-view';
import { BranchBills } from './branch-bills';
import { BranchProfit as Row, branchProfits } from './branch-profit.util';

/** Branch-wise profit / loss and budget; a branch opens its own view of figures and bills (`?branch=`). */
@Component({
  selector: 'app-branch-profit',
  standalone: true,
  imports: [MatDialogModule, BranchBills],
  templateUrl: './branch-profit.html',
  styleUrl: './branch-profit.scss',
})
export class BranchProfit {
  private readonly acc = inject(AccountsService);
  private readonly dialog = inject(MatDialog);

  readonly from = input.required<string>();
  readonly to = input.required<string>();
  /** The branch that is open; null shows every branch's card. */
  readonly branch = input<string | null>(null);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly inr = inr;
  readonly displayDate = displayDate;

  /** Only the open branch, when one is; totals and exports follow. */
  readonly rows = computed<Row[]>(() => {
    const all = branchProfits(
      { vouchers: this.acc.vouchers(), ledgers: this.acc.ledgers(), bills: this.acc.bills(), budgets: this.acc.budgets() },
      this.from(), this.to(),
    );
    const branch = this.branch();
    return branch ? all.filter(r => r.branch === branch) : all;
  });
  readonly totals = computed(() => this.rows().reduce(
    (t, r) => ({ income: t.income + r.income, expenses: t.expenses + r.expenses, profit: t.profit + r.profit, budget: t.budget + r.budget, spent: t.spent + r.spent, left: t.left + r.left }),
    { income: 0, expenses: 0, profit: 0, budget: 0, spent: 0, left: 0 },
  ));

  /** One scale for every branch's income and expense bars, so they compare across cards. */
  private readonly largest = computed(() => Math.max(1, ...this.rows().flatMap(r => [r.income, r.expenses])));

  width(amount: number): number {
    return Math.max(0, (amount / this.largest()) * 100);
  }

  /** Profit (or loss) as a share of income; nothing without income. */
  margin(row: Pick<Row, 'income' | 'profit'>): string {
    return row.income > 0 ? `${((row.profit / row.income) * 100).toFixed(1)}% margin` : '';
  }

  used(row: Pick<Row, 'budget' | 'spent'>): number {
    return row.budget > 0 ? (row.spent / row.budget) * 100 : row.spent > 0 ? 100 : 0;
  }

  /** A navigation, so the browser's Back returns to the cards. */
  open(branch: string | null): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { branch } });
  }

  openBill(billId: string): void {
    this.dialog.open(BillView, { data: { billId }, width: '920px', maxWidth: '96vw' });
  }

  private period(): string {
    return `${displayDate(this.from())} to ${displayDate(this.to())}`;
  }

  private summary() {
    return [...this.rows(), { branch: 'TOTAL', ...this.totals() }].map(({ branch, income, expenses, profit, budget, spent, left }) => ({ branch, income, expenses, profit, budget, spent, left }));
  }

  private billRows() {
    return this.rows().flatMap(r => r.bills.map(b => ({ ...b, branch: r.branch, date: displayDate(b.date) })));
  }

  exportExcel(): void {
    const title = ['Renew Plus Hair and Skin Care Pvt Ltd', `Branch Profit & Loss, ${this.period()}`];
    const cols = (list: [string, string][]) => list.map(([header, key]) => ({ header, key, width: 18 }));
    downloadExcel(`branch-profit-loss-${this.from()}-to-${this.to()}`, [
      { name: 'Branch Profit & Loss', titleRows: title, columns: cols([['Branch', 'branch'], ['Income', 'income'], ['Expenses', 'expenses'], ['Profit / Loss', 'profit'], ['Budget', 'budget'], ['Budget Spent', 'spent'], ['Budget Left', 'left']]), rows: this.summary() },
      { name: 'Bills', titleRows: title, columns: cols([['Branch', 'branch'], ['Bill No', 'billNo'], ['Date', 'date'], ['Customer', 'customer'], ['Sales', 'sales'], ['GST', 'gst'], ['Bill Total', 'total'], ['Received', 'received'], ['Due', 'due'], ['Status', 'status']]), rows: this.billRows() },
    ]);
  }

  exportPdf(): void {
    const table = (head: string[], rows: string[][]) =>
      `<table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    printDocument('Branch Profit & Loss', `<div class="doc-head"><h1>Branch Profit &amp; Loss</h1><p>${this.period()}</p></div>`
      + table(['Branch', 'Income', 'Expenses', 'Profit / Loss', 'Budget', 'Spent', 'Left'], this.summary().map(r => [r.branch, inr(r.income), inr(r.expenses), inr(r.profit), inr(r.budget), inr(r.spent), inr(r.left)]))
      + '<h3>Bills</h3>'
      + table(['Branch', 'Bill No', 'Date', 'Customer', 'Sales', 'GST', 'Total', 'Received', 'Due'], this.billRows().map(b => [b.branch, b.billNo, b.date, b.customer, inr(b.sales), inr(b.gst), inr(b.total), inr(b.received), inr(b.due)])));
  }
}
