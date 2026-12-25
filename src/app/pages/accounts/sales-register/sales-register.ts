import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { AccountsService } from '../../../shared/common-services/accounts.service';
import { CanActionDirective } from '../../../shared/directives/can-action.directive';
import { ExcelColumn, downloadExcel } from '../../../shared/utils/export.util';
import { displayDate, inr, isoDate } from '../../../shared/utils/format.util';
import { BillView } from '../bills/bill-view/bill-view';
import { VoucherView } from '../vouchers/voucher-view/voucher-view';
import { SaleType, customerSales, saleBills, saleLines, saleTotals } from './sales-register.util';

/** Letterhead of the printed / exported register. */
const COMPANY = [
  'Renew Plus Hair and Skin Care Pvt Ltd.',
  'No.5, Lakshmi Amman Nagar, Venmanampudur, Kadambattur, Tiruvallur, Tamil Nadu, India, 631203',
  '9150606660, 04446355818',
  'GSTIN No.: 33AAPCR0671L1Z1,  Email: info@renewhairandskincare.com',
];

/** Sale & invoice detail report (with items): bill-wise lines with the GST working, or customer-wise totals. */
@Component({
  selector: 'app-sales-register',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, CanActionDirective],
  templateUrl: './sales-register.html',
  styleUrls: ['../../../shared/styles/erp-page.scss', './sales-register.scss'],
})
export class SalesRegister {
  private readonly acc = inject(AccountsService);
  private readonly dialog = inject(MatDialog);

  readonly today = isoDate();
  readonly from = signal(`${this.today.slice(0, 8)}01`);
  readonly to = signal(this.today);
  readonly type = signal<SaleType | 'All'>('All');
  readonly group = signal<'items' | 'customers'>('items');
  readonly search = signal('');
  readonly types = ['All', 'Service', 'Product'] as const;
  readonly inr = inr;
  readonly displayDate = displayDate;

  private readonly bills = computed(() => saleBills(this.acc.bills(), this.from(), this.to(), this.search()));
  private readonly vouchers = computed(() => new Map(this.acc.vouchers().map(v => [v.id, v.voucherNo])));

  readonly lines = computed(() => saleLines(this.bills(), this.type()));
  readonly totals = computed(() => saleTotals(this.lines()));
  readonly customers = computed(() => customerSales(this.bills()));
  readonly service = computed(() => saleTotals(saleLines(this.bills(), 'Service')).payable);
  readonly product = computed(() => saleTotals(saleLines(this.bills(), 'Product')).payable);

  voucherNo(id: string | undefined): string {
    return (id && this.vouchers().get(id)) || '-';
  }

  openBill(billId: string): void {
    this.dialog.open(BillView, { data: { billId }, width: '920px', maxWidth: '96vw' });
  }

  openVoucher(voucherId: string): void {
    this.dialog.open(VoucherView, { data: { voucherId }, width: '820px', maxWidth: '96vw' });
  }

  exportExcel(): void {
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
        ['Sale Price', 'salePrice'], ['Disc. Amt.', 'discount'], ['Taxable Amt.', 'taxable'], ['CGST Amt.', 'cgst'], ['SGST Amt.', 'sgst'], ['CGST %', 'cgstPercent'], ['SGST %', 'sgstPercent'],
        ['Total GST Amt.', 'gst'], ['Qty', 'qty'], ['Payable Amt.', 'payable'],
      ]),
      rows: this.lines().map(l => ({
        date: displayDate(l.bill.date), customer: l.bill.customerName, gstin: l.bill.customerGstin, hsn: l.hsn, product: l.product, type: l.type, billNo: l.bill.billNo,
        voucher: this.voucherNo(l.bill.salesVoucherId), salePrice: money(l.salePrice), discount: money(l.discount), taxable: money(l.taxable), cgst: money(l.cgst), sgst: money(l.sgst),
        cgstPercent: l.cgstPercent, sgstPercent: l.sgstPercent, gst: money(l.gst), qty: l.qty, payable: money(l.payable),
      })),
      totals: {
        date: 'TOTAL', salePrice: money(t.salePrice), discount: money(t.discount), taxable: money(t.taxable), cgst: money(t.cgst), sgst: money(t.sgst),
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
