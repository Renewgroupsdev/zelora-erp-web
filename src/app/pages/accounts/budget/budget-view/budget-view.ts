import { CommonModule } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { AccountsService } from '../../../../shared/common-services/accounts.service';
import { CanActionDirective } from '../../../../shared/directives/can-action.directive';
import { voucherAmount } from '../../../../shared/models/accounts.model';
import { displayDate, inr } from '../../../../shared/utils/format.util';
import { VoucherView } from '../../vouchers/voucher-view/voucher-view';
import { BudgetForm } from '../budget-form/budget-form';

/** One budget: how much is used, the account it is paid from, and the payments made out of it. */
@Component({
  selector: 'app-budget-view',
  standalone: true,
  imports: [CommonModule, CanActionDirective],
  templateUrl: './budget-view.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', './budget-view.scss'],
})
export class BudgetView {
  private readonly dialogRef = inject(MatDialogRef<BudgetView>);
  private readonly dialog = inject(MatDialog);
  private readonly data = inject<{ budgetId: string }>(MAT_DIALOG_DATA);
  readonly acc = inject(AccountsService);
  readonly inr = inr;
  readonly displayDate = displayDate;
  readonly amountOf = voucherAmount;

  readonly budget = computed(() => this.acc.budgets().find(b => b.id === this.data.budgetId));
  readonly account = computed(() => this.acc.bankAccounts().find(a => a.id === this.budget()?.bankAccountId));
  readonly payments = computed(() => this.acc.vouchers().filter(v => v.budgetId === this.data.budgetId).sort((a, b) => b.date.localeCompare(a.date)));
  readonly used = computed(() => {
    const b = this.budget();
    return !b ? 0 : b.amount > 0 ? Math.round((b.spent / b.amount) * 100) : b.spent > 0 ? 100 : 0;
  });
  readonly monthName = computed(() => {
    const month = this.budget()?.month;
    return month ? new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : '';
  });

  openVoucher(voucherId: string): void {
    this.dialog.open(VoucherView, { width: '820px', maxWidth: 'calc(100vw - 32px)', maxHeight: '92vh', autoFocus: false, data: { voucherId } });
  }

  edit(): void {
    this.dialog.open(BudgetForm, { width: '720px', maxWidth: 'calc(100vw - 32px)', maxHeight: '92vh', autoFocus: false, disableClose: true, data: { budgetId: this.data.budgetId } });
  }

  close(): void {
    this.dialogRef.close();
  }
}
