import { Component, inject, input, output } from '@angular/core';
import { AuthService } from '../../../core/auth/auth.service';
import { CommonFilterCard } from '../../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { LocalListBase } from '../../../shared/components/local-list-base';
import { ExportFormat, FilterOption, TableColumn, TableRow } from '../../../shared/models/common-components.model';
import { downloadExcel } from '../../../shared/utils/export.util';
import { displayDate, inr } from '../../../shared/utils/format.util';
import { BranchBill } from './branch-profit.util';

/** The bills of one branch, in the common filter card and table. */
@Component({
  selector: 'app-branch-bills',
  standalone: true,
  imports: [CommonFilterCard, CommonTableCard],
  template: `
    <app-common-filter-card
      searchPlaceholder="Search by bill no or customer"
      [filters]="filters"
      [showExport]="canExport()"
      (searchChange)="onSearch($event)"
      (filtersChange)="onFiltersChange($event)"
      (exportClick)="export($event)"
    ></app-common-filter-card>
    <app-common-table-card
      [recordCountText]="recordCountText"
      [columns]="columns"
      [rows]="rows"
      [totalRecords]="totalRecords"
      [pageSize]="pageSize"
      [pageSizeOptions]="pageSizeOptions"
      [currentPage]="currentPage"
      [pageInfoText]="pageInfoText"
      [sortActive]="sortActive"
      [sortDirection]="sortDirection"
      (pageChange)="onPageChange($event)"
      (sortChange)="onSortChange($event)"
      (quickActionClick)="view.emit($any($event.row['id']))"
    ></app-common-table-card>
  `,
  styles: `
    :host { display: flex; flex: 0 0 auto; flex-direction: column; gap: 6px; }
  `,
})
export class BranchBills extends LocalListBase {
  private readonly auth = inject(AuthService);
  readonly branch = input.required<string>();
  readonly bills = input.required<BranchBill[]>();
  /** A bill id whose view was asked for. */
  readonly view = output<string>();

  protected readonly noun = 'bills';
  override sortActive = '';
  override filters: FilterOption[] = [
    { key: 'status', label: 'Status', options: ['Unpaid', 'Partially Paid', 'Paid'] },
    { key: 'date', label: 'Date' },
  ];

  columns: TableColumn[] = [
    { key: 'billNo', header: 'Bill No', width: '12%' },
    { key: 'date', header: 'Date', width: '9%' },
    { key: 'customer', header: 'Customer', width: '17%' },
    { key: 'sales', header: 'Sales', width: '10%' },
    { key: 'gst', header: 'GST', width: '9%' },
    { key: 'total', header: 'Bill Total', width: '11%' },
    { key: 'received', header: 'Received', width: '11%' },
    { key: 'due', header: 'Due', width: '9%' },
    { key: 'status', header: 'Status', type: 'badge', width: '8%' },
    { key: 'actions', header: 'Action', type: 'quickActions', width: '5%', sortable: false },
  ];

  protected allRows(): TableRow[] {
    return this.bills().map(b => ({
      id: b.id, billNo: b.billNo, date: displayDate(b.date), __date: b.date, customer: b.customer, status: b.status,
      sales: inr(b.sales), __sales: b.sales, gst: inr(b.gst), __gst: b.gst, total: inr(b.total), __total: b.total,
      received: inr(b.received), __received: b.received, due: inr(b.due), __due: b.due,
      actions: [{ key: 'view', icon: 'bi-eye-fill', label: 'View bill', variant: 'primary' }],
    }));
  }

  canExport(): boolean {
    return this.auth.hasActionAccess('export-balance-sheet');
  }

  export(format: ExportFormat): void {
    if (format === 'xlsx') downloadExcel(`bills-${this.branch()}`, [this.exportSheet('Bills')]);
    else this.exportAs(format, 'bills', `${this.branch()} bills`);
  }
}
