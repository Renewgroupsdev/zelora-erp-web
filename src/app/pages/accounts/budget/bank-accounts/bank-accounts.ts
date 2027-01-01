import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import Swal from 'sweetalert2';
import { AccountsService } from '../../../../shared/common-services/accounts.service';
import { BranchOptionsService } from '../../../../shared/common-services/branch-options.service';
import { CanActionDirective } from '../../../../shared/directives/can-action.directive';
import { BankAccount } from '../../../../shared/models/accounts.model';

/** The company bank accounts of one branch / franchise: list, add, remove. */
@Component({
  selector: 'app-bank-accounts',
  standalone: true,
  imports: [FormsModule, CanActionDirective],
  templateUrl: './bank-accounts.html',
  styleUrl: '../../../../shared/styles/erp-dialog.scss',
})
export class BankAccounts {
  private readonly dialogRef = inject(MatDialogRef<BankAccounts>);
  private readonly data = inject<{ branch?: string }>(MAT_DIALOG_DATA);
  readonly acc = inject(AccountsService);
  readonly branchOptions = inject(BranchOptionsService);

  readonly saving = signal(false);
  readonly error = signal('');
  branch = this.data.branch ?? '';
  form = { bankName: '', accountNo: '', ifsc: '' };

  constructor() {
    this.branchOptions.ensure();
  }

  accounts() {
    return this.acc.bankAccounts().filter(a => a.branch === this.branch);
  }

  async add(): Promise<void> {
    if (this.saving()) return;
    const unit = this.branchOptions.options().find(o => o.name === this.branch);
    const f = { bankName: this.form.bankName.trim(), accountNo: this.form.accountNo.replace(/\s/g, ''), ifsc: this.form.ifsc.trim().toUpperCase() };
    this.error.set(
      !unit ? 'Select the branch / franchise.'
        : !f.bankName ? 'Enter the bank name.'
          : !/^\d{6,20}$/.test(f.accountNo) ? 'Account number must be 6-20 digits (numbers only, no letters).'
            : !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(f.ifsc) ? 'Enter a valid IFSC (e.g. HDFC0001234).' : '',
    );
    if (this.error()) return;
    this.saving.set(true);
    const error = await this.acc.addBankAccount({ branchType: unit!.type, branchId: unit!.id, ...f });
    this.saving.set(false);
    if (error) this.error.set(error);
    else this.form = { bankName: '', accountNo: '', ifsc: '' };
  }

  async remove(account: BankAccount): Promise<void> {
    const answer = await Swal.fire({
      icon: 'warning', title: 'Remove bank account?', text: `${account.bankName} · ${account.accountNo}`,
      showCancelButton: true, confirmButtonText: 'Remove', cancelButtonText: 'Keep', confirmButtonColor: '#dc4c4c',
    });
    if (!answer.isConfirmed) return;
    this.error.set((await this.acc.removeBankAccount(account.id)) ?? '');
  }

  close(): void {
    this.dialogRef.close();
  }
}
