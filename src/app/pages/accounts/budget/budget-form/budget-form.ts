import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { AccountsService } from '../../../../shared/common-services/accounts.service';
import { BranchOptionsService } from '../../../../shared/common-services/branch-options.service';
import { CanActionDirective } from '../../../../shared/directives/can-action.directive';
import { isoDate } from '../../../../shared/utils/format.util';
import { BankAccounts } from '../bank-accounts/bank-accounts';

/** Add or change one budget. Its branch and month stay once saved. */
@Component({
  selector: 'app-budget-form',
  standalone: true,
  imports: [FormsModule, CanActionDirective],
  templateUrl: './budget-form.html',
  styleUrl: '../../../../shared/styles/erp-dialog.scss',
})
export class BudgetForm {
  private readonly dialogRef = inject(MatDialogRef<BudgetForm>);
  private readonly dialog = inject(MatDialog);
  private readonly data = inject<{ budgetId?: string; branch?: string }>(MAT_DIALOG_DATA);
  readonly acc = inject(AccountsService);
  readonly branchOptions = inject(BranchOptionsService);

  readonly editing = this.acc.budgets().find(b => b.id === this.data.budgetId);
  readonly typeNames = computed(() => [...new Set(this.acc.budgets().map(b => b.name))].sort());
  readonly saving = signal(false);
  readonly error = signal('');

  branch = this.editing?.branch ?? this.data.branch ?? '';
  month = this.editing?.month ?? isoDate().slice(0, 7);
  name = this.editing?.name ?? '';
  amount: number | null = this.editing?.amount ?? null;
  bankAccountId = this.editing?.bankAccountId ?? '';

  constructor() {
    this.branchOptions.ensure();
  }

  accounts() {
    return this.acc.bankAccounts().filter(a => a.branch === this.branch);
  }

  /** The one chosen; a single one needs no choosing. */
  account() {
    const list = this.accounts();
    return list.find(a => a.id === this.bankAccountId) ?? (list.length === 1 ? list[0] : undefined);
  }

  addAccount(): void {
    this.dialog.open(BankAccounts, { width: '720px', maxWidth: 'calc(100vw - 32px)', maxHeight: '92vh', autoFocus: false, disableClose: true, data: { branch: this.branch } });
  }

  async save(): Promise<void> {
    if (this.saving()) return;
    const unit = this.editing ? { type: this.editing.branchType, id: this.editing.branchId } : this.branchOptions.options().find(o => o.name === this.branch);
    const name = this.name.trim();
    const amount = Number(this.amount);
    const account = this.account();
    this.error.set(
      !unit ? 'Select the branch / franchise.'
        : !this.month ? 'Choose the month.'
          : !name ? 'Enter the budget type.'
            : this.amount === null || !(amount >= 0) ? 'Enter the budget amount.'
              : !account ? 'Choose the bank account.' : '',
    );
    if (this.error()) return;
    this.saving.set(true);
    const error = await this.acc.saveBudget({ id: this.editing?.id, name, branchType: unit!.type, branchId: unit!.id, month: this.month, amount, bankAccountId: account!.id });
    this.saving.set(false);
    if (error) this.error.set(error);
    else this.dialogRef.close();
  }

  close(): void {
    this.dialogRef.close();
  }
}
