import { Bill, COMPANY_GSTIN } from '../../../shared/models/accounts.model';
import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { Sort } from '@angular/material/sort';
import { AccountsService } from '../../../shared/common-services/accounts.service';
import { CommonFilterCard } from '../../../shared/components/common-filter-card/common-filter-card';
import { AuthService } from '../../../core/auth/auth.service';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { CommonFilterState, ExportFormat, FilterOption, TableColumn, TableRow } from '../../../shared/models/common-components.model';
import { ExcelColumn, downloadExcel, escapeHtml, printDocument } from '../../../shared/utils/export.util';
import { displayDate, inr, isoDate } from '../../../shared/utils/format.util';
import { BillView } from '../bills/bill-view/bill-view';
import { VoucherView } from '../vouchers/voucher-view/voucher-view';
import { SaleType, customerSales, saleBills, saleLines, saleTotals, serviceSaleBill } from './sales-register.util';

/** Letterhead of the printed / exported register. */
const COMPANY = [
  'Renew Plus Hair and Skin Care Pvt Ltd.',
  'No.5, Lakshmi Amman Nagar, Venmanampudur, Kadambattur, Tiruvallur, Tamil Nadu, India, 631203',
  '9150606660, 04446355818',
  `GSTIN No.: ${COMPANY_GSTIN},  Email: info@renewhairandskincare.com`,
];

const col = (key: string, header: string, extra: Partial<TableColumn> = {}): TableColumn => ({ key, header, ...extra });

/** Sale & invoice detail report (with items): bill-wise lines with the GST working, or customer-wise totals. */
@Component({
  selector: 'app-sales-register',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, CommonFilterCard, CommonTableCard],
  templateUrl: './sales-register.html',
  styleUrls: ['../../../shared/styles/erp-page.scss', './sales-register.scss'],
})
export class SalesRegister {
  private readonly acc = inject(AccountsService);
  private readonly dialog = inject(MatDialog);

  readonly today = isoDate();
  private readonly monthStart = `${this.today.slice(0, 8)}01`;
  readonly from = signal(this.monthStart);
  readonly to = signal(this.today);
  readonly type = signal<SaleType | 'All'>('All');
  readonly group = signal<'items' | 'customers'>('items');
  readonly search = signal('');
  private readonly auth = inject(AuthService);
  readonly branch = signal<string[]>([]);
  readonly filters: FilterOption[] = [
    { key: 'date', label: 'Date', emptyLabel: 'This month' },
    { key: 'source', label: 'Sale Type', options: ['Service', 'Product'] },
    { key: 'branch', label: 'Branch', options: this.acc.branches, multiSelect: true },
    { key: 'status', label: 'Payment Status', options: ['Paid', 'Partially Paid', 'Unpaid'] },
    { key: 'type', label: 'Tax Type', options: ['CGST + SGST', 'IGST'] },
    // `telecaller` is a spare single-choice slot of the shared filter state.
    { key: 'telecaller', label: 'GSTIN', options: ['With GSTIN', 'Without GSTIN'] },
  ];
  readonly inr = inr;
  readonly displayDate = displayDate;

  private readonly extra = signal<{ status: string | null; tax: string | null; gstin: string | null }>({ status: null, tax: null, gstin: null });

  private readonly serviceSales = signal<Bill[]>([]);
  private readonly bills = computed(() => saleBills([...this.acc.bills(), ...this.serviceSales()], this.from(), this.to(), this.search())
    .filter(b => !this.branch().length || this.branch().includes(b.branch))
    .filter(b => this.matches(b)));
  private readonly vouchers = computed(() => new Map(this.acc.vouchers().map(v => [v.id, v.voucherNo])));

  readonly lines = computed(() => saleLines(this.bills(), this.type()));
  readonly totals = computed(() => saleTotals(this.lines()));
  readonly customers = computed(() => customerSales(this.bills()));
  readonly service = computed(() => saleTotals(saleLines(this.bills(), 'Service')).payable);
  readonly product = computed(() => saleTotals(saleLines(this.bills(), 'Product')).payable);

  readonly itemColumns: TableColumn[] = [
    col('date', 'Date'), col('customer', 'Customer'), col('gstin', 'GSTIN'), col('hsn', 'HSN/SAC'), col('product', 'Product / Service'),
    col('billNo', 'Inv No', { type: 'lead' }), col('voucher', 'Voucher No'), col('salePrice', 'Sale Price'), col('discount', 'Disc.'), col('taxable', 'Taxable'),
    col('cgst', 'CGST'), col('sgst', 'SGST'), col('igst', 'IGST'), col('cgstPercent', 'CGST %'), col('sgstPercent', 'SGST %'), col('gst', 'Total GST'), col('qty', 'Qty'), col('payable', 'Payable'),
    col('actions', 'Action', { type: 'quickActions', sortable: false }),
  ];
  readonly customerColumns: TableColumn[] = [
    col('name', 'Customer'), col('phone', 'Mobile'), col('bills', 'Bills'), col('service', 'Service'), col('product', 'Product'),
    col('total', 'Bill Amount'), col('received', 'Received'), col('balance', 'Balance'),
  ];

  readonly sort = signal<Sort>({ active: '', direction: '' });
  readonly page = signal(1);
  readonly pageSize = signal(10);

  /** The visible page of the current grouping: sorted on the raw values, then formatted for the common table. */
  readonly table = computed(() => {
    const items = this.group() === 'items';
    const all: { raw: Record<string, string | number>; row: () => TableRow }[] = items
      ? this.lines().map((l, i) => {
          const voucherId = l.bill.salesVoucherId;
          const voucher = this.voucherNo(voucherId);
          const raw = {
            date: l.bill.date, customer: l.bill.customerName, gstin: l.bill.customerGstin || '', hsn: l.hsn || '', product: l.product, billNo: l.bill.billNo, voucher,
            salePrice: l.salePrice, discount: l.discount, taxable: l.taxable, cgst: l.cgst, sgst: l.sgst, igst: l.igst, cgstPercent: l.cgstPercent, sgstPercent: l.sgstPercent,
            gst: l.gst, qty: l.qty, payable: l.payable,
          };
          return {
            raw,
            row: (): TableRow => ({
              ...raw, id: i, date: displayDate(l.bill.date), product: `${l.product} (${l.type})`, billNo: { name: l.bill.billNo, noAvatar: true }, billId: l.bill.id,
              salePrice: inr(l.salePrice), discount: inr(l.discount), taxable: inr(l.taxable), cgst: inr(l.cgst), sgst: inr(l.sgst), igst: inr(l.igst),
              cgstPercent: `${l.cgstPercent}%`, sgstPercent: `${l.sgstPercent}%`, gst: inr(l.gst), payable: inr(l.payable), voucherId: voucherId ?? '',
              actions: voucherId ? [{ key: 'voucher', icon: 'bi-journal-text', label: 'View voucher' }] : [],
            }),
          };
        })
      : this.customers().map((c, i) => {
          const raw = { name: c.name, phone: c.phone || '', bills: c.bills, service: c.service, product: c.product, total: c.total, received: c.received, balance: c.balance };
          return {
            raw,
            row: (): TableRow => ({ ...raw, id: i, service: inr(c.service), product: inr(c.product), total: inr(c.total), received: inr(c.received), balance: inr(c.balance) }),
          };
        });

    const { active, direction } = this.sort();
    if (direction && all.length && active in all[0].raw) {
      const sign = direction === 'asc' ? 1 : -1;
      all.sort((a, b) => {
        const x = a.raw[active], y = b.raw[active];
        return sign * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true }));
      });
    }

    const size = this.pageSize();
    const total = all.length;
    const page = Math.min(this.page(), Math.max(1, Math.ceil(total / size)));
    const start = (page - 1) * size;
    const rows = all.slice(start, start + size).map(r => r.row());
    return { rows, total, page, info: total ? `Showing ${start + 1} to ${start + rows.length} of ${total}` : '' };
  });

  constructor() {
    void this.acc.read('reports/service-sales').then(res => {
      if (typeof res !== 'string') this.serviceSales.set(res.data.map(serviceSaleBill));
    });
  }

  private matches(b: Bill): boolean {
    const { status, tax, gstin } = this.extra();
    return (!status || b.status === status)
      && (!tax || (b.taxType === 'IGST') === (tax === 'IGST'))
      && (!gstin || !!b.customerGstin === (gstin === 'With GSTIN'));
  }

  onFilters(f: CommonFilterState): void {
    // No range picked = this month so far; one end alone leaves the other open.
    const picked = f.dateFrom || f.dateTo;
    this.from.set(picked ? f.dateFrom ?? '' : this.monthStart);
    this.to.set(f.dateTo ?? this.today);
    this.extra.set({ status: f.status, tax: f.type ?? null, gstin: f.telecaller });
    this.type.set((f.source as SaleType | null) ?? 'All');
    this.branch.set([...f.branch]);
    this.page.set(1);
  }

  canExport(): boolean {
    return this.auth.hasActionAccess('export-sales-register');
  }

  export(format: ExportFormat): void {
    if (format === 'xlsx') this.exportExcel();
    else this.printPdf();
  }

  /** The current grouping, every page of it. */
  private printPdf(): void {
    const items = this.group() === 'items';
    const head = items ? ['Date', 'Customer', 'GSTIN', 'HSN/SAC', 'Product / Service', 'Inv No', 'Taxable', 'GST', 'Payable'] : ['Customer', 'Mobile', 'Bills', 'Bill Amount', 'Received', 'Balance'];
    const rows = items
      ? this.lines().map(l => [displayDate(l.bill.date), l.bill.customerName, l.bill.customerGstin, l.hsn, l.product, l.bill.billNo, inr(l.taxable), inr(l.gst), inr(l.payable)])
      : this.customers().map(c => [c.name, c.phone, c.bills, inr(c.total), inr(c.received), inr(c.balance)]);
    const cells = (tag: string, list: unknown[]) => `<tr>${list.map(v => `<${tag}>${escapeHtml(v)}</${tag}>`).join('')}</tr>`;
    printDocument('Sales Register', `<div class="doc-head"><h1>Sales Register</h1><p>${displayDate(this.from())} to ${displayDate(this.to())}</p></div><table><thead>${cells('th', head)}</thead><tbody>${rows.map(r => cells('td', r)).join('')}</tbody></table>`);
  }

  voucherNo(id: string | undefined): string {
    return (id && this.vouchers().get(id)) || '-';
  }

  openBill(billId: string): void {
    if (billId.startsWith('v:')) return this.openVoucher(billId.slice(2));
    this.dialog.open(BillView, { data: { billId }, width: '920px', maxWidth: '96vw' });
  }

  openVoucher(voucherId: string): void {
    this.dialog.open(VoucherView, { data: { voucherId }, width: '820px', maxWidth: '96vw' });
  }

  private exportExcel(): void {
    const t = this.totals();
    const period = `From Date: ${displayDate(this.from())}    To Date: ${displayDate(this.to())}`;
    const titles = [...COMPANY, `Sale & Invoice Detail Report (With Items)${this.type() === 'All' ? '' : ` - ${this.type()}`}`, period];
    const money = (n: number) => Math.round(n * 100) / 100;
    const cols = (list: [string, string][]): ExcelColumn[] => list.map(([header, key]) => ({ header, key, width: 16 }));

    const items = {
      name: 'Sale Invoice Detail',
      titleRows: titles,
      columns: cols([
        ['Date', 'date'], ['Customer Name', 'customer'], ['GST Details', 'gstin'], ['HSN/SAC', 'hsn'], ['Product Name', 'product'], ['Type', 'type'], ['INV No', 'billNo'], ['Voucher No', 'voucher'],
        ['Sale Price', 'salePrice'], ['Disc. Amt.', 'discount'], ['Taxable Amt.', 'taxable'], ['CGST Amt.', 'cgst'], ['SGST Amt.', 'sgst'], ['IGST Amt.', 'igst'], ['CGST %', 'cgstPercent'], ['SGST %', 'sgstPercent'],
        ['Total GST Amt.', 'gst'], ['Qty', 'qty'], ['Payable Amt.', 'payable'],
      ]),
      rows: this.lines().map(l => ({
        date: displayDate(l.bill.date), customer: l.bill.customerName, gstin: l.bill.customerGstin, hsn: l.hsn, product: l.product, type: l.type, billNo: l.bill.billNo,
        voucher: this.voucherNo(l.bill.salesVoucherId), salePrice: money(l.salePrice), discount: money(l.discount), taxable: money(l.taxable), cgst: money(l.cgst), sgst: money(l.sgst), igst: money(l.igst),
        cgstPercent: l.cgstPercent, sgstPercent: l.sgstPercent, gst: money(l.gst), qty: l.qty, payable: money(l.payable),
      })),
      totals: {
        date: 'TOTAL', salePrice: money(t.salePrice), discount: money(t.discount), taxable: money(t.taxable), cgst: money(t.cgst), sgst: money(t.sgst), igst: money(t.igst),
        gst: money(t.gst), qty: t.qty, payable: money(t.payable),
      },
    };

    const summary = {
      name: 'Grand Totals',
      titleRows: titles,
      columns: cols([['Summary of Grand Totals', 'label'], ['Amount', 'amount']]),
      rows: [
        { label: 'Disc. Amt.', amount: money(t.discount) },
        { label: 'Total Taxable Amt.', amount: money(t.taxable) },
        { label: 'Total CGST Amt.', amount: money(t.cgst) },
        { label: 'Total SGST Amt.', amount: money(t.sgst) },
        { label: 'Total IGST Amt.', amount: money(t.igst) },
        { label: 'Total GST Amt.', amount: money(t.gst) },
        { label: 'Total Qty.', amount: t.qty },
        { label: 'Round Off', amount: money(t.roundOff) },
      ],
      totals: { label: 'Grand Total', amount: money(t.grandTotal) },
    };

    const customers = {
      name: 'Customer Wise',
      titleRows: titles,
      columns: cols([['Customer Name', 'name'], ['Mobile', 'phone'], ['Bills', 'bills'], ['Service', 'service'], ['Product', 'product'], ['Bill Amount', 'total'], ['Received', 'received'], ['Balance', 'balance']]),
      rows: this.customers().map(c => ({ ...c, service: money(c.service), product: money(c.product) })),
    };

    downloadExcel(`sale-invoice-detail-${this.from()}-to-${this.to()}`, [items, summary, customers]);
  }
}
