import { PageLoader } from '../../../shared/components/page-loader/page-loader';
import { CommonModule } from '@angular/common';
import { CanActionDirective } from '../../../shared/directives/can-action.directive';
import { Component, computed, inject, signal } from '@angular/core';
import { MatDialogModule } from '@angular/material/dialog';
import { CommonDetailCard } from '../../../shared/components/common-detail-card/common-detail-card';
import { CommonFilterCard } from '../../../shared/components/common-filter-card/common-filter-card';
import { CommonTableCard } from '../../../shared/components/common-table-card/common-table-card';
import { ModuleTabs } from '../../../shared/components/module-tabs/module-tabs';
import { DetailCardData, ExportFormat, FilterOption, TableColumn, TableRow } from '../../../shared/models/common-components.model';
import { Bill, Voucher, billTotals, isOpenProforma, isProductBill, billDue } from '../../../shared/models/accounts.model';
import { displayDate, displayDateTime, inr, isoDate } from '../../../shared/utils/format.util';
import { AccountsListBase } from '../accounts-list-base';
import { AddReceipt } from './add-receipt/add-receipt';
import { BillForm } from './bill-form/bill-form';
import { BillReceipts } from './bill-receipts/bill-receipts';
import { BillView } from './bill-view/bill-view';
import { ActivatedRoute } from '@angular/router';
import Swal from 'sweetalert2';
import { AuthService } from '../../../core/auth/auth.service';
import { ApiDataService } from '../../../core/http/api.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import { openPdf, receiptPdfPath, taxInvoicePdfPath } from './bill-pdf.util';
import { VendorBill, payVendor } from '../books/pay-vendor.util';
import { serviceSaleBill } from '../sales-register/sales-register.util';
import { VoucherView } from '../vouchers/voucher-view/voucher-view';
import { AutoModuleTabs } from '../../../shared/components/module-tabs/auto-module-tabs';

type View = 'Service' | 'Product' | 'Proforma';

/** Which tab a bill lives in: product bills (every line a product) are split out of Service bills. */
const viewOf = (b: Pick<Bill, 'kind' | 'items'>): View => (b.kind === 'Proforma' ? 'Proforma' : isProductBill(b) ? 'Product' : 'Service');

@Component({
  selector: 'app-bills',
  standalone: true,
  imports: [PageLoader, AutoModuleTabs, CommonModule, MatDialogModule, CommonDetailCard, CommonFilterCard, CommonTableCard, ModuleTabs, CanActionDirective],
  templateUrl: './bills.html',
  styleUrl: '../../../shared/styles/erp-page.scss',
})
export class Bills extends AccountsListBase {
  protected readonly noun = 'bills';
  readonly view = signal<View>('Service');
  private readonly auth = inject(AuthService);
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);

  /** Vendor purchase bills (posted goods receipts), listed with the customers' product bills. */
  readonly purchases = signal<VendorBill[]>([]);
  /** Treatment invoices and consultation fees, posted by their own modules: read-only rows of the Service tab. */
  readonly treatments = signal<Bill[]>([]);
  readonly loadError = signal('');
  /** Product tab: only vendor bills past their due date. */
  readonly overdueOnly = signal(false);

  private readonly allColumns: TableColumn[] = [
    { key: 'billNo', header: 'Bill No', width: '11%' },
    { key: 'date', header: 'Date', width: '8%' },
    { key: 'source', header: 'Bill Type', width: '9%' },
    { key: 'flow', header: 'Credit / Debit', type: 'badge', width: '8%' },
    { key: 'custId', header: 'Cust ID', width: '8%' },
    { key: 'customer', header: 'Customer', type: 'lead', width: '14%' },
    { key: 'gstin', header: 'GST No', width: '11%', minWidth: 140 },
    { key: 'branch', header: 'Branch', type: 'branch', width: '9%' },
    { key: 'items', header: 'Services', width: '13%' },
    { key: 'total', header: 'Bill Amount', width: '9%' },
    { key: 'received', header: 'Received', width: '8%' },
    { key: 'balance', header: 'Balance', width: '8%' },
    { key: 'invoice', header: 'Receipt', width: '10%' },
    { key: 'status', header: 'Status', type: 'badge', width: '7%' },
    { key: 'createdAt', header: 'Created At', type: 'text', width: '9%' },
    { key: 'actions', header: 'Action', type: 'quickActions', width: '10%', minWidth: 170, sortable: false },
  ];
  columns = this.columnsFor('Service');

  constructor() {
    super();
    // Opens on the asked-for tab when the role has it, else on the first tab it has.
    const views = (['Service', 'Product', 'Proforma'] as const).filter(v => this.may(`tab-${v.toLowerCase()}-bills`));
    const asked = inject(ActivatedRoute).snapshot.queryParamMap.get('view') === 'product' ? 'Product' : 'Service';
    const first = views.includes(asked) ? asked : views[0];
    if (first && first !== 'Service') this.setView(first);
    void this.loadPosted();
  }

  /** The bills that other modules posted. Reading them needs View Accounts; without it only the Accounts bills are listed. */
  private async loadPosted(): Promise<void> {
    if (!this.auth.hasActionAccess('view-accounts')) {
      this.loadError.set('Treatment bills and vendor purchase bills need the "View Accounts" permission (Roles & Permissions).');
      return;
    }
    const [purchases, treatments] = await Promise.all([this.acc.read('vendor-bills'), this.acc.read('reports/service-sales')]);
    this.loadError.set([purchases, treatments].find(r => typeof r === 'string') ?? '');
    if (typeof purchases !== 'string') this.purchases.set(purchases.data);
    if (typeof treatments !== 'string') this.treatments.set(treatments.data.map(serviceSaleBill));
  }

  override filters = this.filtersFor('Service');
  override sortActive = ''; // Service / Product: newest bill date first; Proforma: API order (new / edited lead)

  readonly stats = computed<DetailCardData[]>(() => {
    const today = isoDate();
    const service = this.acc.bills().filter(b => b.kind === 'Service' && b.status !== 'Cancelled');
    const todays = service.filter(b => b.date === today);
    const proformas = this.acc.bills().filter(b => isOpenProforma(b));
    const collected = this.acc.dayBook(today).receipts;
    return [
      { label: "Today's Billing", value: inr(todays.reduce((s, b) => s + billTotals(b.items).grandTotal, 0)), icon: 'bi-receipt', iconVariant: 'primary', trendText: `${todays.length} bills` },
      { label: "Today's Collection", value: inr(collected), icon: 'bi-cash-coin', iconVariant: 'green' },
      { label: 'Outstanding Receivables', value: inr(this.acc.receivables()), icon: 'bi-hourglass-split', iconVariant: 'orange' },
      { label: 'Open Proformas', value: inr(proformas.reduce((s, b) => s + billTotals(b.items).grandTotal, 0)), icon: 'bi-file-earmark-text', iconVariant: 'blue', trendText: `${proformas.length} quotes` },
    ];
  });

  private filtersFor(view: View): FilterOption[] {
    return [
      { key: 'status', label: 'Status', options: view !== 'Proforma' ? ['Unpaid', 'Partially Paid', 'Paid', 'Cancelled'] : ['Draft', 'Sent', 'Partially Paid', 'Converted', 'Cancelled'] },
      ...(view === 'Proforma' ? [{ key: 'source', label: 'Bill Type', options: ['Service', 'Product'] }] : view === 'Product' ? [{ key: 'source', label: 'Bill Type', options: ['Purchase', 'Product'] }] : [{ key: 'source', label: 'Bill Type', options: ['Service', 'Treatment', 'Consultation'] }]),
      { key: 'branch', label: 'Branch', options: this.acc.branches, multiSelect: true },
      { key: 'date', label: 'Date' },
    ];
  }

  /** One set of columns, worded for the tab. Credit = we receive the money (a sale), Debit = we pay it (a purchase); a proforma is neither yet. Only a proforma has a Tax Invoice column: the bill it became once fully paid. */
  private columnsFor(view: View): TableColumn[] {
    const headers: Record<string, string> = {
      items: view === 'Product' ? 'Products' : view === 'Proforma' ? 'Services / Products' : 'Services',
      customer: view === 'Service' ? 'Customer' : 'Vendor / Customer',
      custId: view === 'Service' ? 'Cust ID' : 'Cust / Vendor ID',
      received: view === 'Product' ? 'Paid / Received' : 'Received',
    };
    return this.allColumns.filter(c => (view === 'Proforma' ? c.key !== 'flow' : c.key !== 'invoice')).map(c => ({ ...c, header: headers[c.key] ?? c.header }));
  }

  setView(view: View): void {
    this.view.set(view);
    this.filters = this.filtersFor(view);
    // Each tab has its own statuses and bill types: the filter card is re-created empty with the tab.
    this.filterState = { status: null, source: null, branch: [], telecaller: null, dateFrom: null, dateTo: null };
    this.searchTerm = '';
    this.overdueOnly.set(false);
    this.columns = this.columnsFor(view);
    this.currentPage = 1;
    this.refresh();
  }

  protected allRows(): TableRow[] {
    const view = this.view();
    if (view === 'Product' && this.overdueOnly()) return this.purchases().filter(p => p.overdue).map(p => this.purchaseRow(p));
    const own = this.acc.bills().filter(b => viewOf(b) === view).map(b => this.toRow(b));
    if (view === 'Proforma') return own;
    const posted = view === 'Product' ? this.purchases().map(p => this.purchaseRow(p)) : this.treatments().map(b => this.treatmentRow(b));
    // Two lists in one table: newest bill date first (rows of the same day keep their list's order).
    return [...own, ...posted].sort((a, b) => String(b['__date']).localeCompare(String(a['__date'])));
  }

  private purchaseRow(p: VendorBill): TableRow {
    const voucher = this.acc.vouchers().find(v => v.type === 'Purchase' && v.reference === p.grn_no);
    return {
      id: `g:${p.id}`, purchaseId: p.id, voucherId: voucher?.id ?? '', source: 'Purchase', flow: 'Debit',
      billNo: p.grn_no,
      date: displayDate(p.date), __date: p.date,
      custId: p.vendor_code || '-',
      customer: { name: p.vendor ?? '-', subtitle: p.invoice_no ? `Invoice ${p.invoice_no}` : '' }, __customer: p.vendor ?? '',
      gstin: p.vendor_gstin || '-',
      searchText: `${p.vendor_code ?? ''} ${p.vendor} ${p.vendor_gstin ?? ''} ${p.invoice_no} ${p.grn_no}`,
      branch: p.branch,
      items: `Goods receipt, due ${displayDate(p.due_date)}${p.debit_notes ? `, less ${inr(p.debit_notes)} debit notes` : ''}`,
      total: inr(p.net), __total: p.net,
      received: inr(p.paid), __received: p.paid,
      balance: inr(p.balance), __balance: p.balance,
      status: p.status,
      createdAt: '-', __createdAt: p.date,
      actions: [
        ...(voucher ? [{ key: 'voucher', icon: 'bi-journal-text', label: 'View voucher', variant: 'primary' as const }] : []),
        ...(p.balance > 0 ? [{ key: 'pay', icon: 'bi-cash-coin', label: 'Pay Vendor', variant: 'default' as const, permission: 'pay-vendor' }] : []),
      ],
    };
  }

  private treatmentRow(b: Bill): TableRow {
    const voucher = this.acc.vouchers().find(v => v.id === b.salesVoucherId);
    return {
      ...this.toRow({ ...b, branch: voucher?.branch ?? '-' }),
      auditId: '', voucherId: b.salesVoucherId ?? '', source: b.billNo.startsWith('CONS-') ? 'Consultation' : 'Treatment',
      createdAt: '-',
      actions: [{ key: 'voucher', icon: 'bi-journal-text', label: 'View voucher', variant: 'primary' }],
    };
  }

  private readonly receiptsByBill = computed(() => {
    const map = new Map<string, Voucher[]>();
    for (const v of this.acc.vouchers()) if (v.type === 'Receipt' && v.billId) map.set(v.billId, [...(map.get(v.billId) ?? []), v]);
    return map;
  });

  /** Payments of a bill, oldest first. A bill generated from a proforma was paid through the proforma's receipts. */
  private receiptsOf(b: Bill): Voucher[] {
    const map = this.receiptsByBill();
    return [...(map.get(b.convertedFromId ?? '') ?? []), ...(map.get(b.id) ?? [])].sort((x, y) => Number(x.id) - Number(y.id));
  }

  /** One receipt opens straight away; several are listed to choose from. */
  private showReceipts(b: Bill): void {
    const receipts = this.receiptsOf(b);
    if (receipts.length === 1) return openPdf(this.api, this.toast, receiptPdfPath(receipts[0].id));
    this.openDialog(BillReceipts, { bill: b, receipts }, '560px');
  }

  private toRow(b: Bill): TableRow {
    const t = billTotals(b.items);
    const balance = b.status === 'Cancelled' || b.status === 'Converted' ? 0 : billDue(b);
    const invoice = b.kind === 'Service' ? b : b.convertedToId ? this.acc.bills().find(x => x.id === b.convertedToId) : undefined;
    const receipts = this.receiptsOf(b);
    return {
      id: b.id, auditId: b.id, source: isProductBill({ ...b, kind: 'Service' }) ? 'Product' : 'Service', invoice: invoice?.billNo ?? '-', flow: 'Credit',
      billNo: b.billNo,
      date: displayDate(b.date), __date: b.date,
      custId: b.customerCode || '-',
      customer: { name: b.customerName, subtitle: [b.partyType === 'vendor' ? 'Vendor' : '', b.customerPhone || b.customerGstin].filter(Boolean).join(' · ') },
      __customer: b.customerName,
      gstin: b.customerGstin || '-',
      searchText: `${b.customerCode ?? ''} ${b.customerName} ${b.customerPhone} ${b.customerGstin}`,
      branch: b.branch,
      items: b.items.map(i => i.description).join(', ') + (b.financePartner ? ` · EMI: ${b.financePartner}, ${b.emiMonths} months` : ''),
      total: inr(t.grandTotal), __total: t.grandTotal,
      received: inr(b.paidAmount), __received: b.paidAmount,
      balance: inr(balance), __balance: balance,
      status: b.status,
      createdAt: displayDateTime(b.createdAt), __createdAt: b.createdAt,
      actions: [
        { key: 'view', icon: 'bi-eye-fill', label: 'View / Print', variant: 'primary' },
        // Paying the rest generates the tax invoice; a part payment gives a receipt bill.
        ...(isOpenProforma(b)
          ? [{ key: 'collect', icon: 'bi-cash-coin', label: 'Collect Payment / Generate Receipt', variant: 'default' as const, permission: 'record-bill-payment', fixedLabel: true }]
          : []),
        ...(receipts.length ? [{ key: 'receipts', icon: 'bi-receipt', label: `Receipt bills (${receipts.length})`, variant: 'default' as const, permission: 'download-voucher-pdf', fixedLabel: true, fixedIcon: true }] : []),
        ...(invoice && invoice.status !== 'Cancelled' ? [{ key: 'invoice', icon: 'bi-file-earmark-pdf', label: `Tax Invoice PDF ${invoice.billNo}`, variant: 'default' as const, permission: 'download-bill-pdf', fixedLabel: true, fixedIcon: true }] : []),
      ],
    };
  }

  /** Money received against a service / product bill, or paid on a vendor's: found by customer / vendor ID or mobile. */
  addReceipt(): void {
    const view = this.view() === 'Product' ? 'Product' : 'Service';
    this.openDialog<AddReceipt, boolean>(AddReceipt, { view, purchases: this.purchases() }, '720px').afterClosed().subscribe(posted => {
      if (posted) void this.loadPosted();
    });
  }

  newBill(): void {
    this.openDialog<BillForm, Bill>(BillForm, null, '1000px').afterClosed().subscribe(bill => {
      if (!bill) return;
      if (this.view() !== 'Proforma') this.setView('Proforma');
      this.openDialog(BillView, { billId: bill.id }, '920px');
    });
  }

  async open(row: TableRow, action?: string): Promise<void> {
    if (action === 'pay') {
      const bill = this.purchases().find(p => p.id === row['purchaseId']);
      if (bill && await payVendor(this.acc, bill.vendor_id, [bill])) await this.loadPosted();
      return;
    }
    if (row['purchaseId'] || row['voucherId']) {
      if (row['voucherId']) this.openDialog(VoucherView, { voucherId: row['voucherId'] });
      return;
    }
    const bill = this.acc.bills().find(b => b.id === row['id']);
    if (action === 'receipts' && bill) return this.showReceipts(bill);
    if (action === 'invoice' && bill) return openPdf(this.api, this.toast, taxInvoicePdfPath(bill.convertedToId ?? bill.id));
    this.openDialog(BillView, { billId: row['id'], collect: action === 'collect' }, '920px');
  }

  export(format: ExportFormat): void {
    this.exportAs(format, `${this.view().toLowerCase()}-bills`, `${this.view()} Bills`);
  }
}
