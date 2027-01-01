import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import Swal from 'sweetalert2';
import { BillUploads } from '../bill-uploads/bill-uploads';
import { ExpenseRequestView } from '../../expenses/expense-request-view/expense-request-view';
import { CanActionDirective } from '../../../../shared/directives/can-action.directive';
import { AccountsService, BillUpload, LEDGER } from '../../../../shared/common-services/accounts.service';
import { SearchSelect, SelectOption } from '../../../../shared/components/search-select/search-select';
import { ExpenseRequest, Voucher, voucherAmount } from '../../../../shared/models/accounts.model';
import { inr, isoDate } from '../../../../shared/utils/format.util';

type PaymentType = 'Expenses' | 'Other';

interface PaymentRow {
  ledgerId: string;
  description: string;
  amount: number | null;
}

const newRow = (ledgerId = ''): PaymentRow => ({ ledgerId, description: '', amount: null });

/**
 * New voucher = a payment. "Expenses": the expense is found by its bill number and approved / paid there; a paid one is only
 * shown. "Other": a name and expense lines, under the voucher number it will get. Both end on the voucher, with its receipt.
 */
@Component({
  selector: 'app-voucher-form',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, BillUploads, ExpenseRequestView, SearchSelect, CanActionDirective],
  templateUrl: './voucher-form.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', './voucher-form.scss'],
})
export class VoucherForm {
  private readonly dialogRef = inject(MatDialogRef<VoucherForm, Voucher>);
  readonly acc = inject(AccountsService);

  readonly today = isoDate();
  readonly type = signal<PaymentType>('Expenses');
  readonly expenseId = signal('');
  readonly bills = signal<BillUpload[]>([]);
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);
  readonly voucherNo = signal('');
  /** The expense looked up; its Reject / Approve buttons sit in this dialog's footer. */
  readonly expenseView = viewChild(ExpenseRequestView);

  date = this.today;
  branch = this.acc.branches[0] ?? '';
  paidTo = '';
  lines: PaymentRow[] = [newRow()];
  readonly expenseTypes = computed(() => this.acc.ledgersIn(['Direct Expenses', 'Indirect Expenses']));
  method: 'Cash' | 'Bank Transfer' = 'Cash';
  budgetId = '';
  bankAccountId = '';

  accounts() {
    return this.acc.bankAccounts().filter(a => a.branch === this.branch);
  }

  /** The one chosen; else the one the budget uses; a single one needs no choosing. */
  account() {
    const list = this.accounts();
    return list.find(a => a.id === this.bankAccountId) ?? list.find(a => a.id === this.budget()?.bankAccountId) ?? (list.length === 1 ? list[0] : undefined);
  }
  reference = '';

  /** Every expense that can be looked up by bill number: waiting, approved, paid and rejected. */
  readonly expenses = computed<SelectOption[]>(() => {
    const requests = this.acc.expenseRequests().filter(r => r.status !== 'Cancelled');
    const listed = new Set(requests.map(r => r.expenseNo));
    const label = (no: string, name: string, amount: number, status: string) => ({ label: `${no} · ${name} · ${inr(amount)}`, hint: status });
    return [
      ...requests.map(r => ({ value: r.id, ...label(r.expenseNo, r.employeeName, r.amount, r.status === 'Pending Approval' ? 'Pending' : r.status) })),
      // Paid before expenses went through approval: there is only the voucher.
      ...this.acc.vouchers().filter(v => v.expenseNo && !listed.has(v.expenseNo)).map(v => ({ value: `voucher:${v.id}`, ...label(v.expenseNo!, v.paidTo ?? '-', voucherAmount(v), 'Paid') })),
    ];
  });

  constructor() {
    // Default to the first branch once GET /branches/options has answered.
    this.acc.loadBranches().subscribe(list => { if (!this.branch && list.length) this.branch = list[0].name; });
    effect(() => { if (this.type() === 'Other') untracked(() => void this.loadVoucherNo()); });
  }

  setType(type: PaymentType): void {
    this.type.set(type);
    this.expenseId.set('');
    this.error.set(null);
  }

  /** An expense already paid by a voucher and never a request. */
  paidVoucher(): Voucher | undefined {
    const id = this.expenseId();
    return id.startsWith('voucher:') ? this.acc.vouchers().find(v => `voucher:${v.id}` === id) : undefined;
  }

  async loadVoucherNo(): Promise<void> {
    const date = this.date;
    this.voucherNo.set('');
    if (!date) return;
    const res = await this.acc.read(`vouchers/next-payment-no?date=${date}`);
    if (date === this.date && typeof res !== 'string') this.voucherNo.set(res.data.voucher_no);
  }

  /** Budget types of the chosen branch in the payment's month. */
  budgets() {
    const month = this.date.slice(0, 7);
    return this.acc.budgets().filter(b => b.branch === this.branch && b.month === month);
  }

  /** The chosen one; a single type needs no choosing. */
  budget() {
    const list = this.budgets();
    return list.find(b => b.id === this.budgetId) ?? (list.length === 1 ? list[0] : undefined);
  }

  /** Paid: show the voucher, where the receipt is. */
  done(voucherId: string): void {
    this.dialogRef.close(this.acc.vouchers().find(v => v.id === voucherId));
  }

  total(): number {
    return Math.round(this.lines.reduce((s, l) => s + (Number(l.amount) || 0), 0) * 100) / 100;
  }

  addLine(): void {
    this.lines = [...this.lines, newRow()];
  }

  removeLine(i: number): void {
    if (this.lines.length > 1) this.lines = this.lines.filter((_, x) => x !== i);
  }

  /** A new expense type is a ledger under Indirect Expenses; it goes on the first line without a type. */
  async newExpenseType(): Promise<void> {
    const answer = await Swal.fire({
      title: 'New expense head', input: 'text', inputPlaceholder: 'e.g. Courier', inputAttributes: { maxlength: '60' },
      showCancelButton: true, confirmButtonText: 'Add', inputValidator: v => (v.trim().length < 2 ? 'Enter the name.' : null),
    });
    if (!answer.isConfirmed) return;
    const ledger = await this.acc.addLedger({ name: String(answer.value).trim(), group: 'Indirect Expenses', openingBalance: 0 });
    if (typeof ledger === 'string') { this.error.set(ledger); return; }
    const empty = this.lines.find(l => !l.ledgerId);
    if (empty) empty.ledgerId = ledger.id;
    else this.lines = [...this.lines, newRow(ledger.id)];
  }

  async save(): Promise<void> {
    if (this.saving()) return;
    const amount = this.total();
    // A line left completely empty is not used; a half-filled one is a mistake.
    const used = this.lines.filter(l => l.ledgerId || l.description.trim() || Number(l.amount));
    const budget = this.budget();
    this.error.set(
      !this.paidTo.trim() ? 'Enter the name.'
        : !used.length ? 'Enter at least one payment line.'
          : used.some(l => !l.ledgerId) ? 'Select the details on every line.'
            : used.some(l => !(Number(l.amount) > 0)) ? 'Enter the amount on every line.'
          : this.budgets().length && !budget ? 'Choose the budget type.'
            : this.method !== 'Cash' && !this.account() ? (this.accounts().length ? 'Choose the bank account to pay from.' : 'This branch has no bank account. Add it in Accounts > Budget.') : null);
    if (this.error()) return;
    // Internet banking goes out of the branch's bank account.
    const account = this.method === 'Cash' ? undefined : this.account();
    const paidFrom = this.method === 'Cash' ? this.acc.idOf(LEDGER.cash) : account!.ledgerId;
    const lines = used.map(l => ({ ledgerId: l.ledgerId, description: l.description.trim(), qty: 1, rate: Number(l.amount), amount: Number(l.amount) }));

    this.saving.set(true);
    const result = await this.acc.postVoucher({
      type: 'Payment', date: this.date, branch: this.branch, mode: this.method, narration: '', bills: this.bills(),
      paidTo: this.paidTo.trim(), budgetId: budget?.id, bankAccountId: account?.id, reference: this.method === 'Cash' ? undefined : this.reference.trim() || undefined,
      lines, entries: [...lines.map(l => ({ ledgerId: l.ledgerId, debit: l.amount, credit: 0 })), { ledgerId: paidFrom, debit: 0, credit: amount }],
    });
    this.saving.set(false);
    if (typeof result === 'string') this.error.set(result);
    else this.dialogRef.close(result);
  }

  close(): void {
    this.dialogRef.close();
  }
}
