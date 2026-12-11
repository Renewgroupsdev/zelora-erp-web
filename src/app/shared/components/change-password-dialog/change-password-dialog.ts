import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { finalize } from 'rxjs';
import { ApiDataService } from '../../../core/http/api.service';
import { ApiRoutesConstants } from '../../common-services/api-route-constants';
import { ToastService } from '../../common-services/toast.service';

interface LoginRow { id: number; name: string; email: string; role: string; type: string; code: string; phone: string }

/**
 * Super Admin / Admin: pick any login (a management user or an HR employee's login) and set a new password for it.
 * The person is signed out everywhere and uses the new password next time.
 */
@Component({
  selector: 'app-change-password-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule],
  templateUrl: './change-password-dialog.html',
  styleUrls: ['../../styles/erp-dialog.scss', './change-password-dialog.scss'],
})
export class ChangePasswordDialog implements OnInit {
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);
  private readonly dialogRef = inject(MatDialogRef<ChangePasswordDialog, boolean>);

  readonly logins = signal<LoginRow[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly search = signal('');
  readonly selected = signal<LoginRow | null>(null);
  readonly filtered = computed(() => {
    const term = this.search().trim().toLowerCase();
    const rows = this.logins();
    return (term ? rows.filter(r => `${r.code} ${r.name} ${r.email} ${r.phone} ${r.role}`.toLowerCase().includes(term)) : rows).slice(0, 100);
  });

  password = '';
  confirm = '';
  showPassword = false;
  error = '';

  ngOnInit(): void {
    this.api.GetAllPages(ApiRoutesConstants.USER_LIST).subscribe({
      next: (users: any[]) => {
        this.logins.set((users ?? []).map(u => ({
          id: u.id,
          name: u.name ?? '',
          email: u.email ?? '',
          role: u.role?.name ?? '',
          type: u.user_type === 'staff' || u.employee_code ? 'Employee' : 'Corporate',
          code: u.employee_code ?? '',
          phone: u.phone_no ?? '',
        })).sort((a, b) => a.name.localeCompare(b.name)));
        this.loading.set(false);
      },
      error: () => { this.loading.set(false); this.toast.error('Failed to load users. Please try again.'); },
    });
  }

  initials(name: string): string {
    return name.trim().split(/\s+/).slice(0, 2).map(p => p[0]?.toUpperCase()).join('') || '?';
  }

  onSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  pick(row: LoginRow): void {
    this.selected.set(row);
    this.error = '';
  }

  get mismatch(): boolean {
    return !!this.confirm && this.password !== this.confirm;
  }

  save(): void {
    const target = this.selected();
    if (!target) { this.error = 'Choose the user or employee first.'; return; }
    if (this.password.length < 6) { this.error = 'Password must be at least 6 characters.'; return; }
    if (this.password !== this.confirm) { this.error = 'Passwords do not match.'; return; }

    this.error = '';
    this.saving.set(true);
    this.api.POST(`${ApiRoutesConstants.USER_ADD}/${target.id}/change-password`, {
      password: this.password,
      password_confirmation: this.confirm,
    }).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: (res: any) => {
        if (res?.success === false) { this.error = res?.message || 'Failed to change password.'; return; }
        this.toast.success(res?.message || 'Password changed');
        this.dialogRef.close(true);
      },
      error: (err: any) => {
        const first = err?.error?.errors ? (Object.values(err.error.errors)[0] as string[])?.[0] : null;
        this.error = first || err?.error?.message || 'Failed to change password.';
      },
    });
  }

  close(): void {
    this.dialogRef.close(false);
  }
}

export function openChangePassword(dialog: MatDialog): MatDialogRef<ChangePasswordDialog, boolean> {
  return dialog.open(ChangePasswordDialog, {
    width: '520px',
    maxWidth: 'calc(100vw - 24px)',
    maxHeight: '92vh',
    autoFocus: false,
    disableClose: true,
  });
}
