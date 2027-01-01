import { CommonModule } from '@angular/common';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import Swal from 'sweetalert2';
import { ApiDataService } from '../../../../core/http/api.service';
import { AccountsService } from '../../../../shared/common-services/accounts.service';
import { ToastService } from '../../../../shared/common-services/toast.service';
import { CanActionDirective } from '../../../../shared/directives/can-action.directive';
import { ExpenseRequest, travelText } from '../../../../shared/models/accounts.model';
import { displayDate, isoDate } from '../../../../shared/utils/format.util';
import { openPdf } from '../../bills/bill-pdf.util';

/**
 * One expense request. From Expenses it is only shown, with its status. From Vouchers (its own dialog, or inside New Voucher)
 * it is verified, approved and paid in one go; when the payment is refused (budget too low...) it stays approved and unpaid.
 */
@Component({
  selector: 'app-expense-request-view',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, CanActionDirective],
  host: { style: 'display: block' },
  templateUrl: './expense-request-view.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', './expense-request-view.scss'],
})
export class ExpenseRequestView {
  private readonly dialogRef = inject(MatDialogRef<ExpenseRequestView, string>, { optional: true });
  private readonly data = inject<{ requestId?: string; viewOnly?: boolean } | null>(MAT_DIALOG_DATA, { optional: true });
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);
  readonly acc = inject(AccountsService);

  /** Set when shown inside New Voucher, which has its own header and footer (the buttons are there). */
  readonly embeddedId = input('');
  readonly paid = output<string>();
  readonly viewOnly = !!this.data?.viewOnly;

  private last!: ExpenseRequest;
  readonly request = computed(() => (this.last = this.acc.expenseRequests().find(r => r.id === (this.embeddedId() || this.data?.requestId)) ?? this.last));
  readonly busy = signal(false);
  readonly error = signal('');
  readonly today = isoDate();
  readonly displayDate = displayDate;
  readonly travelText = travelText;

  date = this.today;
  method: 'Cash' | 'Bank Transfer' = 'Bank Transfer';
  reference = '';
  reason = '';
  readonly reasonError = signal('');

  budgetId = '';
  bankAccountId = '';

  /** The company bank accounts of the expense's branch. */
  accounts() {
    const r = this.request();
    return this.acc.bankAccounts().filter(a => a.branchType === r.branchType && a.branchId === r.branchId);
  }

  /** The one chosen; else the one the budget uses; a single one needs no choosing. */
  account() {
    const list = this.accounts();
    return list.find(a => a.id === this.bankAccountId) ?? list.find(a => a.id === this.budget()?.bankAccountId) ?? (list.length === 1 ? list[0] : undefined);
  }

  /** The branch's budget types for the month of the payment date. */
  budgets() {
    const r = this.request();
    return this.acc.budgets().filter(b => b.branchType === r.branchType && b.branchId === r.branchId && b.month === this.date.slice(0, 7));
  }

  /** The chosen one; a single type needs no choosing. */
  budget() {
    const list = this.budgets();
    return list.find(b => b.id === this.budgetId) ?? (list.length === 1 ? list[0] : undefined);
  }

  openBill(id: string): void {
    openPdf(this.api, this.toast, `accounts/expense-requests/${this.request().id}/attachments/${id}`);
  }

  /** Needs the reason typed in the box first. */
  async reject(): Promise<void> {
    const reason = this.reason.trim();
    this.reasonError.set(reason.length < 5 ? 'Enter the reason for rejecting (at least 5 letters).' : '');
    if (this.reasonError()) return;
    if (!(await this.act('reject', { reason }))) this.refused(this.error(), 'Not rejected');
  }

  /** Approves (when still waiting) and pays. A refused payment is alerted and the expense stays approved, unpaid. */
  async pay(): Promise<void> {
    this.error.set('');
    const budget = this.budget();
    if (!budget) { this.refused(this.budgets().length ? 'Choose the budget type.' : 'No budget for this branch in this month. Add it in Accounts > Budget.'); return; }
    const account = this.method === 'Cash' ? undefined : this.account();
    if (this.method === 'Bank Transfer' && !account) { this.refused(this.accounts().length ? 'Choose the bank account to pay from.' : 'This branch has no bank account. Add it in Accounts > Budget.'); return; }
    if (this.method === 'Bank Transfer' && !this.reference.trim()) { this.refused('Enter the bank transaction reference.'); return; }
    if (this.request().status === 'Pending Approval' && !(await this.act('approve'))) { this.refused(this.error(), 'Not approved'); return; }
    const voucherId = await this.act('pay', { date: this.date, budget_id: Number(budget.id), bank_account_id: account ? Number(account.id) : null, method: this.method, reference: this.reference.trim() || null });
    if (!voucherId) { this.refused(this.error()); return; }
    this.paid.emit(voucherId);
    if (!this.embeddedId()) this.dialogRef?.close(voucherId);
  }

  /** Waiting for approval or payment, on a screen that acts on it. */
  open(): boolean {
    return !this.viewOnly && (this.request().status === 'Pending Approval' || this.request().status === 'Approved');
  }

  private refused(message: string, title = 'Payment not done'): void {
    this.error.set(message);
    void Swal.fire({ icon: 'error', title, text: message });
  }

  private async act(action: 'approve' | 'reject' | 'pay', body: Record<string, unknown> = {}): Promise<string | null> {
    if (this.busy()) return null;
    this.error.set('');
    this.busy.set(true);
    const res = await this.acc.expenseAction(this.request().id, action, body);
    this.busy.set(false);
    if (typeof res === 'string') { this.error.set(res); return null; }
    return res.resultId;
  }

  close(): void {
    this.dialogRef?.close();
  }
}
