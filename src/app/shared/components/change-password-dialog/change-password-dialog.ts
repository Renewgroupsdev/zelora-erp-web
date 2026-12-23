import { CommonModule } from '@angular/common';
import { Component, ElementRef, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { finalize } from 'rxjs';
import { ApiDataService } from '../../../core/http/api.service';
import { ApiRoutesConstants } from '../../common-services/api-route-constants';
import { ToastService } from '../../common-services/toast.service';

interface LoginRow { id: number; name: string; email: string; role: string; type: string; code: string; phone: string; photo: string }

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
export class ChangePasswordDialog implements OnInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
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

  readonly open = signal(false);
  /** Fixed position of the list (viewport coordinates), so the dialog body cannot clip it. */
  readonly panelStyle = signal<Record<string, string>>({});

  password = '';
  confirm = '';
  showPassword = false;
  error = '';
  private generated = '';
  /** The temporary password just saved, shown this one time. */
  readonly issued = signal('');

  /** Random, without look-alike characters (0/O, 1/l/I). */
  generate(): void {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    this.generated = Array.from(crypto.getRandomValues(new Uint32Array(12)), n => chars[n % chars.length]).join('');
    this.password = this.confirm = this.generated;
    this.showPassword = true;
    this.error = '';
  }

  copy(): void {
    navigator.clipboard.writeText(this.issued()).then(() => this.toast.success('Password copied'));
  }

  done(): void {
    this.dialogRef.close(true);
  }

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
          // the API always returns a URL (the default avatar when none is set): only show a real upload
          photo: u.profile_photo ? (u.profile_photo_url ?? '') : '',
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
    this.closeList();
  }

  toggleList(): void {
    if (this.open()) { this.closeList(); return; }
    this.search.set('');
    this.open.set(true);
    this.place();
    window.addEventListener('scroll', this.reposition, true);
    window.addEventListener('resize', this.reposition);
    // focus the search box once the list is drawn
    setTimeout(() => this.host.nativeElement.querySelector<HTMLInputElement>('.cp-search input')?.focus());
  }

  private closeList(): void {
    this.open.set(false);
    window.removeEventListener('scroll', this.reposition, true);
    window.removeEventListener('resize', this.reposition);
  }

  private readonly reposition = (event?: Event): void => {
    if (event?.target instanceof Element && event.target.closest('.cp-panel')) return;
    this.place();
  };

  /** Opens below the field, or above it when there is more room there. */
  private place(): void {
    const trigger = this.host.nativeElement.querySelector('.cp-trigger')?.getBoundingClientRect();
    if (!trigger) return;
    const margin = 8;
    const below = window.innerHeight - trigger.bottom - margin;
    const above = trigger.top - margin;
    const up = below < 280 && above > below;
    const room = Math.max(180, Math.min(340, (up ? above : below) - 4));
    this.panelStyle.set({
      position: 'fixed',
      left: `${trigger.left}px`,
      width: `${trigger.width}px`,
      maxHeight: `${room}px`,
      ...(up ? { bottom: `${window.innerHeight - trigger.top + 4}px`, top: 'auto' } : { top: `${trigger.bottom + 4}px`, bottom: 'auto' }),
    });
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event): void {
    if (this.open() && !this.host.nativeElement.querySelector('.cp-select')?.contains(event.target as Node)) this.closeList();
  }

  ngOnDestroy(): void {
    this.closeList();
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
    const temporary = this.password === this.generated;
    this.saving.set(true);
    this.api.POST(`${ApiRoutesConstants.USER_ADD}/${target.id}/change-password`, {
      password: this.password,
      password_confirmation: this.confirm,
      must_change_password: temporary,
    }).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: (res: any) => {
        if (res?.success === false) { this.error = res?.message || 'Failed to change password.'; return; }
        this.toast.success(res?.message || 'Password changed');
        if (temporary) { this.issued.set(this.password); return; }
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
