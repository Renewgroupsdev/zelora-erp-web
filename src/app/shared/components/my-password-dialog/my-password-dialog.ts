import { CommonModule } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { finalize } from 'rxjs';
import { ApiDataService } from '../../../core/http/api.service';
import { ApiRoutesConstants } from '../../common-services/api-route-constants';
import { ToastService } from '../../common-services/toast.service';
import { AuthService } from '../../../core/auth/auth.service';

/** Every signed-in user / employee changes their own password: current password, then the new one twice. */
@Component({
  selector: 'app-my-password-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule],
  templateUrl: './my-password-dialog.html',
  styleUrls: ['../../styles/erp-dialog.scss', './my-password-dialog.scss'],
})
export class MyPasswordDialog {
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);
  private readonly dialogRef = inject(MatDialogRef<MyPasswordDialog, boolean>);

  /** True after an admin issued a temporary password: the dialog can only be left by changing it or logging out. */
  readonly forced = !!inject<{ forced?: boolean } | null>(MAT_DIALOG_DATA, { optional: true })?.forced;
  private readonly auth = inject(AuthService);

  readonly saving = signal(false);
  current = '';
  password = '';
  confirm = '';
  showPassword = false;
  error = '';

  get mismatch(): boolean {
    return !!this.confirm && this.password !== this.confirm;
  }

  save(): void {
    if (!this.current) { this.error = 'Enter your current password.'; return; }
    if (this.password.length < 6) { this.error = 'New password must be at least 6 characters.'; return; }
    if (this.password === this.current) { this.error = 'The new password must be different from the current one.'; return; }
    if (this.password !== this.confirm) { this.error = 'Passwords do not match.'; return; }

    this.error = '';
    this.saving.set(true);
    this.api.POST(ApiRoutesConstants.AUTH_CHANGE_PASSWORD, {
      current_password: this.current,
      password: this.password,
      password_confirmation: this.confirm,
    }).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: (res: any) => {
        if (res?.success === false) { this.error = res?.message || 'Failed to change password.'; return; }
        this.toast.success('Password changed. Use the new password next time you sign in.');
        this.dialogRef.close(true);
      },
      error: (err: any) => {
        const first = err?.error?.errors ? (Object.values(err.error.errors)[0] as string[])?.[0] : null;
        this.error = first || err?.error?.message || 'Failed to change password.';
      },
    });
  }

  logout(): void {
    this.dialogRef.close(false);
    this.auth.signOut().subscribe();
  }

  close(): void {
    this.dialogRef.close(false);
  }
}

export function openMyPassword(dialog: MatDialog, forced = false): MatDialogRef<MyPasswordDialog, boolean> {
  return dialog.open(MyPasswordDialog, {
    data: { forced },
    closeOnNavigation: !forced,
    width: '440px',
    maxWidth: 'calc(100vw - 24px)',
    maxHeight: '92vh',
    autoFocus: false,
    disableClose: true,
  });
}
