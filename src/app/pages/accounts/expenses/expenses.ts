import { CommonModule } from '@angular/common';
import { Component, computed } from '@angular/core';
import { MatDialogModule } from '@angular/material/dialog';
import { AutoModuleTabs } from '../../../shared/components/module-tabs/auto-module-tabs';
import { CommonDetailCard } from '../../../shared/components/common-detail-card/common-detail-card';
import { CommonFilterCard } from '../../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { ModuleTabs } from '../../../shared/components/module-tabs/module-tabs';
import { PageLoader } from '../../../shared/components/page-loader/page-loader';
import { CanActionDirective } from '../../../shared/directives/can-action.directive';
import { ExpenseRequest, Voucher, travelText, voucherAmount } from '../../../shared/models/accounts.model';
import { DetailCardData, ExportFormat, TableColumn, TableRow } from '../../../shared/models/common-components.model';
import { downloadExcel, fileStamp } from '../../../shared/utils/export.util';
import { displayDate, displayDateTime, inr, isoDate } from '../../../shared/utils/format.util';
import { AccountsListBase } from '../accounts-list-base';
import { VoucherView } from '../vouchers/voucher-view/voucher-view';
import { ExpenseForm } from './expense-form/expense-form';
import { ExpenseRequestView } from './expense-request-view/expense-request-view';

/** Expenses from entry to payment: requests not paid yet, and the Payment vouchers of the paid ones. */
@Component({
  selector: 'app-expenses',
  standalone: true,
  imports: [PageLoader, AutoModuleTabs, CommonModule, MatDialogModule, CommonDetailCard, CommonFilterCard, CommonTableCard, ModuleTabs, CanActionDirective],
  templateUrl: './expenses.html',
  styleUrl: '../../../shared/styles/erp-page.scss',
})
export class Expenses extends AccountsListBase {
  protected readonly noun = 'expenses';
  private readonly expenses = computed(() => this.acc.vouchers().filter(v => !!v.expenseNo));

  override filters = [
    { key: 'status', label: 'Status', options: ['Pending', 'Approved', 'Paid', 'Rejected', 'Cancelled'] },
    { key: 'branch', label: 'Branch', options: this.acc.branches, multiSelect: true },
    { key: 'date', label: 'Date' },
  ];

  columns: TableColumn[] = [
    { key: 'date', header: 'Bill Date', width: '9%' },
    { key: 'billNo', header: 'Bill No', width: '11%' },
    { key: 'reference', header: 'Reference Bill No', width: '12%' },
    { key: 'expense', header: 'Expense', width: '15%' },
    { key: 'paidTo', header: 'Employee', width: '11%' },
    { key: 'status', header: 'Status', type: 'badge', width: '9%' },
    { key: 'branch', header: 'Branch', type: 'branch', width: '10%' },
    { key: 'amount', header: 'Amount', width: '9%' },
    { key: 'createdBy', header: 'Entered By', width: '9%' },
    { key: 'createdAt', header: 'Created At', type: 'text', width: '9%' },
    { key: 'actions', header: 'Action', type: 'quickActions', width: '5%', sortable: false },
  ];

  override sortActive = ''; // API order: new / edited expenses lead

  /** Paid ones are listed through their voucher. */
  private readonly requests = computed(() => this.acc.expenseRequests().filter(r => r.status !== 'Paid' && r.status !== 'Cancelled'));

  readonly stats = computed<DetailCardData[]>(() => {
    const paid = this.expenses();
    const card = (label: string, rows: { amount: number }[], icon: string, iconVariant: DetailCardData['iconVariant']): DetailCardData =>
      ({ label, value: inr(rows.reduce((s, r) => s + r.amount, 0)), icon, iconVariant, trendText: `${rows.length} expenses` });
    const rows = (list: Voucher[]) => list.map(v => ({ amount: voucherAmount(v) }));
    const month = paid.filter(v => v.date.startsWith(isoDate().slice(0, 7)));
    return [
      card('Pending', this.requests().filter(r => r.status === 'Pending Approval'), 'bi-hourglass-split', 'orange'),
      card('Approved, not paid', this.requests().filter(r => r.status === 'Approved'), 'bi-wallet2', 'purple'),
      card('Paid this month', rows(month), 'bi-calendar3', 'blue'),
      card('All paid', rows(paid), 'bi-cash-coin', 'green'),
    ];
  });

  private types(v: Voucher): string {
    return [...new Set((v.expenseLines ?? []).map(l => this.acc.ledgerName(l.ledgerId)))].join(', ');
  }

  private references(v: Voucher): string {
    return [...new Set([...(v.attachments ?? []).map(a => a.referenceNo), v.reference].filter(Boolean))].join(', ');
  }

  private requestRow(r: ExpenseRequest): TableRow {
    return {
      id: r.id, request: 1,
      date: displayDate(r.date), __date: r.date,
      billNo: r.expenseNo,
      reference: [...new Set(r.attachments.map(a => a.referenceNo).filter(Boolean))].join(', ') || '-',
      expense: [...new Set(r.lines.map(l => this.acc.ledgerName(l.ledgerId)))].join(', '),
      paidTo: `${r.employeeName} (${r.employeeCode})`,
      searchText: r.lines.map(l => `${l.description} ${travelText(l.travel)}`).join(' '),
      status: r.status === 'Pending Approval' ? 'Pending' : r.status,
      branch: r.branch,
      amount: inr(r.amount), __amount: r.amount,
      createdBy: r.createdBy || '-',
      createdAt: displayDateTime(r.createdAt), __createdAt: r.createdAt,
      actions: [{ key: 'view', icon: 'bi-eye-fill', label: 'View', variant: 'primary' }],
    };
  }

  protected allRows(): TableRow[] {
    return [...this.requests().map(r => this.requestRow(r)), ...this.expenses().map((v): TableRow => {
      const amount = voucherAmount(v);
      const files = v.attachments?.length ?? 0;
      return {
        id: v.id,
        date: displayDate(v.date), __date: v.date,
        billNo: v.expenseNo ?? v.voucherNo,
        reference: this.references(v) || '-',
        expense: this.types(v),
        paidTo: v.employeeCode ? `${v.paidTo} (${v.employeeCode})` : v.paidTo || '-',
        searchText: `${v.voucherNo} ${v.narration} ${(v.expenseLines ?? []).map(l => `${l.description} ${travelText(l.travel)}`).join(' ')}`,
        status: 'Paid',
        branch: v.branch,
        amount: inr(amount), __amount: amount,
        createdBy: v.createdBy || '-',
        createdAt: displayDateTime(v.createdAt), __createdAt: v.createdAt,
        actions: [{ key: 'view', icon: 'bi-eye-fill', label: files ? `View / Print (${files} documents)` : 'View / Print', variant: 'primary' }],
      };
    })];
  }

  newExpense(): void {
    this.openDialog(ExpenseForm, null, '960px');
  }

  open(row: TableRow): void {
    if (!row['request']) { this.openDialog(VoucherView, { voucherId: row['id'] }, '820px'); return; }
    // Only shown here: approval and payment are done from Vouchers.
    this.openDialog(ExpenseRequestView, { requestId: row['id'], viewOnly: true }, '820px');
  }

  export(format: ExportFormat): void {
    if (format === 'xlsx') this.exportExcel();
    else this.exportAs(format, 'expenses', 'Expenses');
  }

  /** Excel: paid expenses, one row per expense line. */
  exportExcel(): void {
    // Money actually paid only; requests are not in the books.
    const ids = new Set(this.filteredRows.filter(r => !r['request']).map(r => r['id']));
    const rows = this.expenses().filter(v => ids.has(v.id)).sort((a, b) => a.date.localeCompare(b.date)).flatMap(v => (v.expenseLines ?? []).map(l => ({
      date: v.date, billNo: v.expenseNo ?? '', voucherNo: v.voucherNo, reference: this.references(v), expense: this.acc.ledgerName(l.ledgerId), details: l.description, travelFrom: l.travel?.from ?? '', travelTo: l.travel?.to ?? '', travelBy: l.travel?.by ?? '', ticketNo: l.travel?.ticketNo ?? '',
      employeeCode: v.employeeCode ?? '', paidTo: v.paidTo ?? '', mode: v.mode ?? '', branch: v.branch, amount: l.amount, narration: v.narration, by: v.createdBy,
    })));
    downloadExcel(`expenses-${fileStamp()}`, [{
      name: 'Expenses',
      columns: [
        { header: 'Bill Date', key: 'date' }, { header: 'Bill No', key: 'billNo' }, { header: 'Voucher No', key: 'voucherNo' }, { header: 'Reference Bill No', key: 'reference' }, { header: 'Expense', key: 'expense' }, { header: 'Details', key: 'details' }, { header: 'Travel From', key: 'travelFrom' }, { header: 'Travel To', key: 'travelTo' }, { header: 'Travel By', key: 'travelBy' }, { header: 'Ticket No', key: 'ticketNo' },
        { header: 'Employee Code', key: 'employeeCode' }, { header: 'Name', key: 'paidTo' }, { header: 'Mode', key: 'mode' }, { header: 'Branch', key: 'branch' }, { header: 'Amount', key: 'amount' }, { header: 'Narration', key: 'narration' }, { header: 'Entered By', key: 'by' },
      ],
      rows,
      totals: { date: 'TOTAL', amount: rows.reduce((s, r) => s + r.amount, 0) },
    }]);
  }
}
