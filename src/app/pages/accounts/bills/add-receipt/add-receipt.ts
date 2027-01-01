import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { AuthService } from '../../../../core/auth/auth.service';
import { ApiDataService } from '../../../../core/http/api.service';
import { AccountsService } from '../../../../shared/common-services/accounts.service';
import { ToastService } from '../../../../shared/common-services/toast.service';
import { billDue, billTotals, isProductBill } from '../../../../shared/models/accounts.model';
import { displayDate, inr, isoDate } from '../../../../shared/utils/format.util';
import { VendorBill } from '../../books/pay-vendor.util';
import { openPdf, receiptPdfPath } from '../bill-pdf.util';

type Kind = 'Service' | 'Product';
type Mode = 'Cash' | 'Bank Transfer';
export const EMI_MONTHS = [3, 6, 9, 12];

/** A bill with money still due: a customer pays us (receipt), or we pay a vendor's goods receipt. */
export interface DueBill {
  key: string;
  billId?: string;
  purchase?: VendorBill;
  billNo: string;
  date: string;
  party: string;
  contact: string;
  branch: string;
  details: string;
  total: number;
  paid: number;
  due: number;
}

/** Find the bills of a customer / vendor by ID or mobile number, and take (or make) the payment of one. */
@Component({
  selector: 'app-add-receipt',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './add-receipt.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', './add-receipt.scss'],
})
export class AddReceipt {
  private readonly dialogRef = inject(MatDialogRef<AddReceipt>);
  private readonly data = inject<{ view: Kind; purchases: VendorBill[] }>(MAT_DIALOG_DATA);
  private readonly auth = inject(AuthService);
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);
  readonly acc = inject(AccountsService);
  readonly inr = inr;
  readonly displayDate = displayDate;
  readonly today = isoDate();

  readonly kind = signal<Kind>(this.data.view);
  query = '';
  readonly searching = signal(false);
  /** null: nothing searched yet. */
  private readonly found = signal<{ billIds: string[]; vendorIds: number[] } | null>(null);
  readonly selected = signal<DueBill | null>(null);
  /** Set once posted: the success panel. */
  readonly done = signal<{ voucherId?: string; voucherNo?: string; amount: number; left: number; party: string; vendor: boolean; financed?: string } | null>(null);
  readonly saving = signal(false);
  readonly error = signal('');

  mode: Mode = 'Cash';
  /** Service bills: pay a part now (possibly nothing) and finance the rest. `mode` is then the down payment's. */
  emi = false;
  readonly emiMonths = EMI_MONTHS;
  readonly partners = signal<string[]>([]);
  partner = '';
  months = 6;
  loanNo = '';
  amount: number | null = null;
  date = this.today;
  reference = '';

  /** The found bills of this tab that still have money due; null before a search. */
  readonly results = computed<DueBill[] | null>(() => {
    const found = this.found();
    if (!found) return null;
    const product = this.kind() === 'Product';
    const sales: DueBill[] = this.acc.bills()
      .filter(b => found.billIds.includes(b.id) && b.kind === 'Service' && b.status !== 'Cancelled' && isProductBill(b) === product && billDue(b) > 0.01)
      .map(b => ({
        key: b.id, billId: b.id, billNo: b.billNo, date: b.date, party: b.customerName, contact: b.customerPhone, branch: b.branch,
        details: b.items.map(i => i.description).join(', '), total: billTotals(b.items).grandTotal, paid: b.paidAmount, due: billDue(b),
      }));
    const purchases: DueBill[] = !product || !this.auth.hasActionAccess('pay-vendor') ? [] : this.data.purchases
      .filter(p => found.vendorIds.includes(p.vendor_id) && p.balance > 0)
      .map(p => ({
        key: `g:${p.id}`, purchase: p, billNo: p.grn_no, date: p.date, party: p.vendor ?? '-', contact: p.invoice_no ? `Invoice ${p.invoice_no}` : '', branch: p.branch,
        details: `Goods receipt, due ${displayDate(p.due_date)}`, total: p.net, paid: p.paid, due: p.balance,
      }));
    return [...sales, ...purchases].sort((a, b) => b.date.localeCompare(a.date));
  });

  setKind(kind: Kind): void {
    this.kind.set(kind);
    this.selected.set(null);
    this.error.set('');
  }

  async find(): Promise<void> {
    const q = this.query.trim();
    this.selected.set(null);
    this.found.set(null);
    this.error.set(q.length < 3 ? 'Enter the ID or the mobile number.' : '');
    if (this.error() || this.searching()) return;
    this.searching.set(true);
    const res = await this.acc.read(`bill-lookup?q=${encodeURIComponent(q)}`);
    this.searching.set(false);
    if (typeof res === 'string') { this.error.set(res); return; }
    this.partners.set(res.data.emi_partners ?? []);
    this.found.set({ billIds: res.data.bill_ids.map(String), vendorIds: res.data.vendor_ids.map(Number) });
    const list = this.results()!;
    if (list.length === 1) this.choose(list[0]);
  }

  choose(bill: DueBill): void {
    this.selected.set(bill);
    this.emi = false;
    this.amount = Math.round(bill.due * 100) / 100;
    this.error.set('');
  }

  /** EMI is offered on a customer's service bill. */
  canEmi(): boolean {
    return this.kind() === 'Service' && !this.selected()?.purchase && this.partners().length > 0;
  }

  setEmi(on: boolean): void {
    this.emi = on;
    this.amount = on ? 0 : Math.round((this.selected()?.due ?? 0) * 100) / 100;
    this.error.set('');
  }

  left(): number {
    return Math.max(0, Math.round(((this.selected()?.due ?? 0) - (Number(this.amount) || 0)) * 100) / 100);
  }

  async save(): Promise<void> {
    const bill = this.selected();
    if (!bill || this.saving()) return;
    const amount = Number(this.amount);
    const emi = this.emi && this.canEmi();
    this.error.set(
      emi && !(amount >= 0 && amount < bill.due) ? `The down payment must be less than ${inr(bill.due)}.`
        : !emi && (!(amount > 0) || amount > bill.due + 0.01) ? `Enter an amount between ₹1 and ${inr(bill.due)}.`
          : !this.date || this.date > this.today ? 'Choose the payment date (not in the future).'
            : emi && !this.partner ? 'Choose the EMI finance partner.'
              : emi && !this.loanNo.trim() ? 'Enter the loan / approval number from the finance partner.'
                : this.mode === 'Bank Transfer' && amount > 0 && !this.reference.trim() ? 'Enter the bank transaction reference.' : '',
    );
    if (this.error()) return;
    const reference = this.mode === 'Cash' ? '' : this.reference.trim();
    const left = this.left();
    this.saving.set(true);
    if (bill.purchase) {
      const error = await this.acc.write('vendor-payments', {
        vendor_id: bill.purchase.vendor_id, amount, mode: this.mode, date: this.date, reference: reference || null,
        allocations: [{ inward_id: bill.purchase.id, amount }],
      });
      if (error) this.error.set(error);
      else this.done.set({ amount, left, party: bill.party, vendor: true });
    } else {
      const result = emi
        ? await this.acc.collectOnEmi(bill.billId!, amount, this.mode, this.date, reference, { partner: this.partner, months: this.months, loan_no: this.loanNo.trim() })
        : await this.acc.collectPayment(bill.billId!, amount, this.mode, this.date, reference);
      if (typeof result === 'string') this.error.set(result);
      else {
        // With nothing paid down there is no receipt, only the journal to the finance partner.
        const receipt = result.type === 'Receipt';
        this.done.set({
          voucherId: receipt ? result.id : undefined, voucherNo: receipt ? result.voucherNo : undefined, amount, left: emi ? 0 : left, party: bill.party, vendor: false,
          financed: emi ? `${inr(bill.due - amount)} financed by ${this.partner}, ${this.months} months` : undefined,
        });
      }
    }
    this.saving.set(false);
  }

  canDownload(): boolean {
    return this.auth.hasActionAccess('download-voucher-pdf');
  }

  download(voucherId: string): void {
    openPdf(this.api, this.toast, receiptPdfPath(voucherId));
  }

  /** True when something was posted, so the list reloads what it keeps itself. */
  close(): void {
    this.dialogRef.close(!!this.done());
  }
}
