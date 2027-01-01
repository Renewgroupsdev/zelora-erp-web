import { PageLoader } from '../../../shared/components/page-loader/page-loader';
import { CommonModule } from '@angular/common';
import { CanActionDirective } from '../../../shared/directives/can-action.directive';
import { Component, computed } from '@angular/core';
import { MatDialogModule } from '@angular/material/dialog';
import { CommonDetailCard } from '../../../shared/components/common-detail-card/common-detail-card';
import { CommonFilterCard } from '../../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { ModuleTabs } from '../../../shared/components/module-tabs/module-tabs';
import { DetailCardData, ExportFormat, TableColumn, TableRow } from '../../../shared/models/common-components.model';
import { CASH_GROUPS, VOUCHER_TYPES, Voucher, VoucherType, voucherAmount } from '../../../shared/models/accounts.model';
import { downloadExcel, fileStamp } from '../../../shared/utils/export.util';
import { displayDate, displayDateTime, inr } from '../../../shared/utils/format.util';
import { AccountsListBase } from '../accounts-list-base';
import { VoucherForm } from './voucher-form/voucher-form';
import { VoucherView } from './voucher-view/voucher-view';
import { ExpenseRequestView } from '../expenses/expense-request-view/expense-request-view';
import { AutoModuleTabs } from '../../../shared/components/module-tabs/auto-module-tabs';

@Component({
  selector: 'app-vouchers',
  standalone: true,
  imports: [PageLoader, AutoModuleTabs, CommonModule, MatDialogModule, CommonDetailCard, CommonFilterCard, CommonTableCard, ModuleTabs, CanActionDirective],
  templateUrl: './vouchers.html',
  styleUrl: '../../../shared/styles/erp-page.scss',
})
export class Vouchers extends AccountsListBase {
  protected readonly noun = 'vouchers';

  override filters = [
    { key: 'status', label: 'Voucher Type', options: VOUCHER_TYPES },
    { key: 'source', label: 'Status', options: ['Pending', 'Approved', 'Paid', 'Rejected', 'Received', 'Posted'] },
    { key: 'branch', label: 'Branch', options: this.acc.branches, multiSelect: true },
    { key: 'date', label: 'Date' },
  ];

  columns: TableColumn[] = [
    { key: 'date', header: 'Date', width: '8%' },
    { key: 'voucherNo', header: 'Voucher No', width: '11%' },
    { key: 'kind', header: 'Type', type: 'badge', width: '8%' },
    { key: 'particulars', header: 'Particulars', width: '13%' },
    { key: 'narration', header: 'Narration', width: '12%' },
    { key: 'source', header: 'Status', type: 'badge', width: '8%' },
    { key: 'mode', header: 'Mode', width: '6%' },
    { key: 'branch', header: 'Branch', type: 'branch', width: '8%' },
    { key: 'amount', header: 'Amount', width: '8%' },
    { key: 'createdAt', header: 'Created At', type: 'text', width: '9%' },
    { key: 'actions', header: 'Action', type: 'quickActions', width: '5%', sortable: false },
  ];

  override sortActive = ''; // API order = updated_at desc: new / edited vouchers lead

  readonly stats = computed<DetailCardData[]>(() => {
    const list = this.acc.vouchers();
    const month = new Date().toISOString().slice(0, 7);
    const sum = (t: VoucherType) => list.filter(v => v.type === t && v.date.startsWith(month)).reduce((s, v) => s + voucherAmount(v), 0);
    return [
      { label: 'Receipts this month', value: inr(sum('Receipt')), icon: 'bi-box-arrow-in-down', iconVariant: 'green' },
      { label: 'Payments this month', value: inr(sum('Payment')), icon: 'bi-box-arrow-up', iconVariant: 'orange' },
      { label: 'Credit Notes', value: inr(sum('Credit Note')), icon: 'bi-arrow-down-left-circle', iconVariant: 'blue', trendText: `${list.filter(v => v.type === 'Credit Note').length} notes` },
      { label: 'Debit Notes', value: inr(sum('Debit Note')), icon: 'bi-arrow-up-right-circle', iconVariant: 'purple', trendText: `${list.filter(v => v.type === 'Debit Note').length} notes` },
    ];
  });

  /** Tally shows the "other side" ledger: party for receipts/payments, debit side otherwise. */
  private particulars(v: Voucher): string {
    const nonCash = v.entries.filter(e => !CASH_GROUPS.includes(this.acc.ledger(e.ledgerId)?.group ?? 'Cash-in-Hand'));
    const show = v.type === 'Contra' ? v.entries.filter(e => e.debit) : nonCash.length ? nonCash : v.entries;
    const main = show.find(e => ['Sundry Debtors', 'Sundry Creditors'].includes(this.acc.ledger(e.ledgerId)?.group ?? '')) ?? show[0];
    const rest = show.length - 1;
    return `${this.acc.ledgerName(main.ledgerId)}${rest > 0 ? ` +${rest}` : ''}`;
  }

  protected allRows(): TableRow[] {
    // Expenses waiting to be approved and paid, and rejected ones: not in the books.
    const pending: TableRow[] = this.acc.expenseRequests().filter(r => r.status === 'Pending Approval' || r.status === 'Approved' || r.status === 'Rejected').map(r => ({
      id: r.id, request: 1,
      date: displayDate(r.date), __date: r.date,
      voucherNo: r.expenseNo,
      kind: 'Expenses',
      status: 'Payment',
      source: r.status === 'Pending Approval' ? 'Pending' : r.status,
      particulars: [...new Set(r.lines.map(l => this.acc.ledgerName(l.ledgerId)))].join(', '),
      narration: r.status === 'Rejected' ? `Rejected: ${r.rejectReason ?? '-'}` : `Pay to ${r.employeeName}`,
      reference: r.expenseNo,
      searchText: r.lines.map(l => l.description).join(' '),
      mode: '-',
      branch: r.branch,
      amount: inr(r.amount), __amount: r.amount,
      createdAt: displayDateTime(r.createdAt), __createdAt: r.createdAt,
      actions: [r.status === 'Rejected' ? { key: 'view', icon: 'bi-eye-fill', label: 'View', variant: 'primary' } : { key: 'view', icon: 'bi-cash-coin', label: 'Approve / Pay', variant: 'primary' }],
    }));
    return [...pending, ...this.acc.vouchers().map((v): TableRow => {
      const amount = voucherAmount(v);
      return {
        id: v.id,
        date: displayDate(v.date), __date: v.date,
        voucherNo: v.voucherNo,
        kind: v.expenseNo ? 'Expenses' : 'Voucher',
        status: v.type,
        source: v.type === 'Payment' ? 'Paid' : v.type === 'Receipt' ? 'Received' : 'Posted',
        particulars: this.particulars(v),
        narration: v.narration || (v.paidTo ? `Paid to ${v.paidTo}` : '-'),
        searchText: `${v.reference ?? ''} ${v.expenseNo ?? ''} ${v.paidTo ?? ''} ${(v.expenseLines ?? []).map(x => x.description).join(' ')} ${v.entries.map(e => this.acc.ledgerName(e.ledgerId)).join(' ')}`,
        mode: v.mode ?? '-',
        branch: v.branch,
        amount: inr(amount), __amount: amount,
        createdAt: displayDateTime(v.createdAt), __createdAt: v.createdAt,
        actions: [{ key: 'view', icon: 'bi-eye-fill', label: v.attachments?.length ? `View / Print (${v.attachments.length} bills)` : 'View / Print', variant: 'primary' }],
      };
    })];
  }

  newVoucher(): void {
    this.openDialog<VoucherForm, Voucher>(VoucherForm, null, '960px')
      .afterClosed().subscribe(v => { if (v) this.openDialog(VoucherView, { voucherId: v.id }, '820px'); });
  }

  open(row: TableRow): void {
    if (!row['request']) { this.openDialog(VoucherView, { voucherId: row['id'] }, '820px'); return; }
    this.openDialog<ExpenseRequestView, string>(ExpenseRequestView, { requestId: row['id'] }, '820px')
      .afterClosed().subscribe(voucherId => { if (voucherId) this.openDialog(VoucherView, { voucherId }, '820px'); });
  }

  export(format: ExportFormat): void {
    if (format === 'xlsx') this.exportExcel();
    else this.exportAs(format, 'vouchers', 'Vouchers');
  }

  /** Voucher register (one row per voucher) + Tally-style entry-wise sheet (one row per Dr/Cr line). */
  exportExcel(): void {
    const ids = new Set(this.filteredRows.filter(r => !r['request']).map(r => r['id']));
    const list = this.acc.vouchers().filter(v => ids.has(v.id)).sort((a, b) => a.date.localeCompare(b.date));
    downloadExcel(`vouchers-${fileStamp()}`, [
      {
        name: 'Voucher Register',
        columns: [{ header: 'Date', key: 'date' }, { header: 'Voucher No', key: 'no' }, { header: 'Type', key: 'kind' }, { header: 'Voucher Type', key: 'type' }, { header: 'Particulars', key: 'particulars' }, { header: 'Reference', key: 'ref' }, { header: 'Mode', key: 'mode' }, { header: 'Branch', key: 'branch' }, { header: 'Amount', key: 'amount' }, { header: 'Narration', key: 'narration' }],
        rows: list.map(v => ({ date: v.date, no: v.voucherNo, kind: v.expenseNo ? 'Expenses' : 'Voucher', type: v.type, particulars: this.particulars(v), ref: v.reference ?? '', mode: v.mode ?? '', branch: v.branch, amount: voucherAmount(v), narration: v.narration })),
        totals: { date: 'TOTAL', amount: list.reduce((s, v) => s + voucherAmount(v), 0) },
      },
      {
        name: 'Entries (Dr-Cr)',
        columns: [{ header: 'Date', key: 'date' }, { header: 'Voucher No', key: 'no' }, { header: 'Type', key: 'type' }, { header: 'Ledger', key: 'ledger' }, { header: 'Group', key: 'group' }, { header: 'Debit', key: 'debit' }, { header: 'Credit', key: 'credit' }],
        rows: list.flatMap(v => v.entries.map(e => ({ date: v.date, no: v.voucherNo, type: v.type, ledger: this.acc.ledgerName(e.ledgerId), group: this.acc.ledger(e.ledgerId)?.group, debit: e.debit || '', credit: e.credit || '' }))),
        totals: { date: 'TOTAL', debit: list.reduce((s, v) => s + voucherAmount(v), 0), credit: list.reduce((s, v) => s + voucherAmount(v), 0) },
      },
    ]);
  }
}
