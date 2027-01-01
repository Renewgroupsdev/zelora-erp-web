import { Component, OnInit, inject, input, signal } from '@angular/core';
import { AccountsService } from '../../../shared/common-services/accounts.service';
import { CommonFilterCard } from '../../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { LocalListBase } from '../../../shared/components/local-list-base';
import { ExportFormat, FilterOption, TableColumn, TableRow } from '../../../shared/models/common-components.model';
import { displayDate, inr, isoDate } from '../../../shared/utils/format.util';
import { BooksField, BooksForm, BooksFormData } from './books-form';

export type BooksKind = 'assets' | 'loans' | 'packages' | 'years';
type Row = Record<string, any>;
type Action = { key: string; icon: string; label: string; variant: string };

const MODES = ['Bank Transfer', 'Cash', 'UPI', 'Card', 'Cheque'];
const col = (key: string, header: string, type?: TableColumn['type']): TableColumn => ({ key, header, width: '10%', ...(type ? { type } : {}) });
const MONEY = ['cost', 'depreciation', 'book_value', 'principal', 'emi', 'outstanding', 'total', 'earned', 'pending'];
const DATES = ['purchase_date', 'next_due', 'date', 'start_date', 'end_date', 'closed_on'];

const COLUMNS: Record<BooksKind, TableColumn[]> = {
  assets: [col('name', 'Asset'), col('category', 'Category'), col('purchase_date', 'Bought'), col('method', 'Method'), col('cost', 'Cost'), col('depreciation', 'Depreciation'), col('book_value', 'Net Book Value'), col('status', 'Status', 'badge')],
  loans: [col('name', 'Loan'), col('lender', 'Lender'), col('principal', 'Amount'), col('annual_rate', 'Rate % p.a.'), col('emi', 'EMI'), col('paid_text', 'EMIs Paid'), col('outstanding', 'Outstanding'), col('next_due', 'Next Due'), col('status', 'Status', 'badge')],
  packages: [col('invoice_no', 'Invoice'), col('date', 'Date'), col('customer', 'Customer'), col('sessions_text', 'Sessions Done'), col('total', 'Package (excl. GST)'), col('earned', 'Earned'), col('pending', 'Liability'), col('status', 'Status', 'badge')],
  years: [col('label', 'Financial Year'), col('start_date', 'From'), col('end_date', 'To'), col('closed_on', 'Closed On'), col('status', 'Status', 'badge')],
};
const NOUNS: Record<BooksKind, string> = { assets: 'assets', loans: 'loans', packages: 'packages', years: 'years' };

/** One register behind the Balance Sheet: fixed assets, loans, treatment packages or financial years. */
@Component({
  selector: 'app-books-panel',
  standalone: true,
  imports: [CommonFilterCard, CommonTableCard],
  template: `
    <app-common-filter-card searchPlaceholder="Search" [filters]="filters" [showExport]="true" (searchChange)="onSearch($event)" (filtersChange)="onFiltersChange($event)" (exportClick)="export($event)">
      @if (kind() === 'assets') {
        <button type="button" class="books-btn" (click)="addAsset()"><i class="bi bi-plus-lg"></i> Add asset</button>
        <button type="button" class="books-btn" (click)="depreciate()"><i class="bi bi-graph-down"></i> Post depreciation</button>
      } @else if (kind() === 'loans') {
        <button type="button" class="books-btn" (click)="addLoan()"><i class="bi bi-plus-lg"></i> Add loan</button>
      } @else if (kind() === 'years') {
        <button type="button" class="books-btn" (click)="accrueSalary()"><i class="bi bi-people"></i> Post salary to books</button>
      }
    </app-common-filter-card>
    @if (error()) { <p class="error-text" role="alert">{{ error() }}</p> }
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
      (quickActionClick)="act($event.action, $any($event.row['source']))"
    ></app-common-table-card>
  `,
  styles: `
    :host { display: flex; flex: 0 0 auto; flex-direction: column; gap: 6px; }
    .books-btn { padding: 5px 12px; border: 1px solid var(--border-soft); border-radius: 8px; background: var(--app-surface-solid); color: var(--primary-dark); font-weight: 600; font-size: 12px; white-space: nowrap; cursor: pointer; }
  `,
})
export class BooksPanel extends LocalListBase implements OnInit {
  private readonly acc = inject(AccountsService);
  readonly kind = input.required<BooksKind>();
  private readonly data = signal<Row[]>([]);
  readonly error = signal('');
  columns: TableColumn[] = [];
  override filters: FilterOption[] = [];
  protected noun = 'records';

  ngOnInit(): void {
    const kind = this.kind();
    this.columns = [...COLUMNS[kind], { key: 'actions', header: 'Action', type: 'quickActions', width: '8%', sortable: false }];
    this.noun = NOUNS[kind];
    void this.load();
  }

  async load(): Promise<void> {
    const res = await this.acc.read('registers');
    if (typeof res === 'string') return this.error.set(res);
    this.data.set(res.data[this.kind()] ?? []);
  }

  protected allRows(): TableRow[] {
    return this.data().map(source => {
      const row: Row = { ...source, source, actions: this.actionsFor(source) };
      if ('paid' in source) row['paid_text'] = `${source['paid']} of ${source['tenure_months']}`;
      if ('sessions' in source) row['sessions_text'] = `${source['completed']} of ${source['sessions']}`;
      for (const key of MONEY) if (typeof source[key] === 'number') Object.assign(row, { [key]: inr(source[key]), [`__${key}`]: source[key] });
      for (const key of DATES) if (source[key]) Object.assign(row, { [key]: displayDate(source[key]), [`__${key}`]: source[key] });
      return row as TableRow;
    });
  }

  private actionsFor(row: Row): Action[] {
    const active = row['status'] === 'Active';
    switch (this.kind()) {
      case 'assets': return active ? [{ key: 'dispose', icon: 'bi-box-arrow-right', label: 'Sell or write off', variant: 'danger' }] : [];
      case 'loans': return active ? [{ key: 'pay', icon: 'bi-cash-coin', label: 'Pay next EMI', variant: 'primary' }] : [];
      case 'packages': return active ? [{ key: 'close', icon: 'bi-x-circle', label: 'Cancel / expire and refund', variant: 'danger' }] : [];
      default: return row['status'] === 'Closed'
        ? [{ key: 'reopen', icon: 'bi-unlock', label: 'Reopen year', variant: 'primary' }]
        : row['end_date'] < isoDate() ? [{ key: 'close-year', icon: 'bi-lock', label: 'Close and lock year', variant: 'danger' }] : [];
    }
  }

  act(action: string, row: Row): void {
    const today = isoDate();
    if (action === 'dispose') {
      this.form({ title: `Dispose: ${row['name']}`, note: 'Enter 0 to write it off.', saveLabel: 'Dispose', fields: [
        { key: 'date', label: 'Date', type: 'date', value: today }, { key: 'amount', label: 'Sale amount', type: 'number', value: 0 }, { key: 'mode', label: 'Received by', type: 'select', options: MODES },
      ] }, `assets/${row['id']}/dispose`);
    } else if (action === 'pay') {
      this.form({ title: `Pay EMI: ${row['name']}`, note: `${inr(row['emi'])} to ${row['lender']}`, saveLabel: 'Pay EMI', fields: [
        { key: 'date', label: 'Payment date', type: 'date', value: today }, { key: 'mode', label: 'Paid by', type: 'select', options: MODES },
      ] }, `loans/${row['id']}/pay`);
    } else if (action === 'close') {
      this.form({ title: `Close package ${row['invoice_no']}`, note: `Unearned ${inr(row['pending'])}. What is not refunded becomes income.`, saveLabel: 'Close package', fields: [
        { key: 'refund', label: 'Refund amount', type: 'number', value: row['pending'] }, { key: 'mode', label: 'Refund by', type: 'select', options: MODES }, { key: 'reason', label: 'Reason', type: 'text' },
      ] }, `packages/${row['appointment_id']}/close`);
    } else {
      const closing = action === 'close-year';
      this.form({ title: `${closing ? 'Close' : 'Reopen'} ${row['label']}`, note: closing ? 'No entry can be dated in or before this year until it is reopened.' : 'Entries can be dated in this year again.', saveLabel: closing ? 'Close year' : 'Reopen year', fields: [] }, `years/${row['year']}/${closing ? 'close' : 'reopen'}`);
    }
  }

  addAsset(): void {
    const fields: BooksField[] = [
      { key: 'name', label: 'Asset name', type: 'text' },
      { key: 'category', label: 'Category', type: 'select', options: ['Hair Treatment Machines', 'Skin Treatment Machines', 'Laser Equipment', 'Facial Equipment', 'Treatment Beds', 'Reception Furniture', 'Computers and Laptops', 'CCTV Equipment', 'Office Equipment', 'Interior Improvements', 'Vehicles'] },
      { key: 'purchase_date', label: 'Purchase date', type: 'date', value: isoDate() }, { key: 'cost', label: 'Cost', type: 'number' },
      { key: 'paid_from', label: 'Paid from', type: 'select', options: ['Bank', 'Cash', 'Opening'] },
      { key: 'method', label: 'Depreciation method', type: 'select', options: ['SLM', 'WDV'] },
      { key: 'useful_life_months', label: 'Useful life in months (SLM)', type: 'number', optional: true },
      { key: 'wdv_rate', label: 'Yearly rate % (WDV)', type: 'number', optional: true },
      { key: 'salvage_value', label: 'Salvage value', type: 'number', optional: true },
      { key: 'supplier', label: 'Supplier', type: 'text', optional: true }, { key: 'invoice_no', label: 'Invoice no', type: 'text', optional: true },
    ];
    this.form({ title: 'Add fixed asset', note: '"Opening" posts nothing: put its value in the asset ledger opening balance.', saveLabel: 'Save asset', fields }, 'assets');
  }

  depreciate(): void {
    this.form({ title: 'Post depreciation', note: 'Posts every unposted month up to the one chosen.', saveLabel: 'Post', fields: [{ key: 'month', label: 'Up to month', type: 'month' }] }, 'assets/depreciation');
  }

  addLoan(): void {
    this.form({ title: 'Add loan', saveLabel: 'Save loan', fields: [
      { key: 'name', label: 'Loan for', type: 'text' }, { key: 'lender', label: 'Lender', type: 'text' }, { key: 'principal', label: 'Loan amount', type: 'number' },
      { key: 'annual_rate', label: 'Interest % per year', type: 'number' }, { key: 'tenure_months', label: 'Months', type: 'number' },
      { key: 'disbursed_on', label: 'Received on', type: 'date', value: isoDate() }, { key: 'first_emi_date', label: 'First EMI date', type: 'date' },
      { key: 'received_in', label: 'Received in', type: 'select', options: ['Bank', 'Cash', 'Opening'] },
    ] }, 'loans');
  }

  accrueSalary(): void {
    this.form({ title: 'Post salary to books', note: 'Accrues the month\'s processed payslips. Marking them paid posts the payment.', saveLabel: 'Post salary', fields: [{ key: 'month', label: 'Salary month', type: 'month' }] }, 'payroll/accrue');
  }

  export(format: ExportFormat): void {
    this.exportAs(format, this.kind(), this.kind()[0].toUpperCase() + this.kind().slice(1));
  }

  private form(data: Omit<BooksFormData, 'submit'>, path: string): void {
    const submit = async (values: Record<string, string>) => {
      // Blank optional fields are left out so the server's defaults apply.
      const refused = await this.acc.write(path, Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '')));
      if (!refused) await Promise.all([this.load(), this.acc.load(true)]);
      return refused;
    };
    this.openDialog(BooksForm, { ...data, submit }, '760px');
  }
}
