import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { finalize } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { ApiDataService } from '../../core/http/api.service';
import { ToastService } from '../../shared/common-services/toast.service';
import { ApiRoutesConstants } from '../../shared/common-services/api-route-constants';
import { KYC_ACCEPT, KYC_MAX_BYTES } from '../../shared/models/hr.model';

type DocKey = 'aadhaar' | 'pan';

/** KYC documents and bank details of an employee added by HR, shown in a popup from the reminder bar. */
@Component({
  selector: 'app-complete-profile',
  standalone: true,
  imports: [FormsModule, MatDialogModule],
  templateUrl: './complete-profile.html',
  styleUrls: ['../../shared/styles/erp-dialog.scss', './complete-profile.scss'],
})
export class CompleteProfile implements OnInit {
  private readonly api = inject(ApiDataService);
  private readonly auth = inject(AuthService);
  private readonly ref = inject(MatDialogRef<CompleteProfile>);
  private readonly toast = inject(ToastService);

  readonly accept = KYC_ACCEPT;
  readonly name = signal('');
  readonly has = signal<Record<DocKey, boolean>>({ aadhaar: false, pan: false });
  readonly files: Partial<Record<DocKey, File>> = {};
  readonly fileError = signal<Partial<Record<DocKey, string>>>({});
  readonly saving = signal(false);
  readonly submitted = signal(false);
  readonly error = signal('');
  model = { aadhaar_number: '', pan_number: '', uan: '', bank_name: '', account_no: '', ifsc: '' };

  ngOnInit(): void {
    this.api.GET(ApiRoutesConstants.HR_MY_ONBOARDING).subscribe({
      next: (res: any) => {
        const d = res?.data;
        if (!d?.pending) return this.done();
        this.name.set(d.name ?? '');
        this.has.set({ aadhaar: !!d.has_aadhaar, pan: !!d.has_pan });
        this.model = { ...this.model, uan: d.uan ?? '', bank_name: d.bank_name ?? '', ifsc: d.ifsc ?? '' };
      },
      error: () => this.error.set('Your details could not be loaded. Reload the page.'),
    });
  }

  pick(key: DocKey, input: HTMLInputElement): void {
    const file = input.files?.[0];
    const bad = !file ? '' : !/\.(pdf|jpe?g|png)$/i.test(file.name) ? 'Upload a PDF, JPG or PNG file.' : file.size > KYC_MAX_BYTES ? 'File is larger than 1 MB.' : '';
    this.files[key] = bad ? undefined : file;
    this.fileError.update(e => ({ ...e, [key]: bad }));
    if (bad) input.value = '';
  }

  save(form: NgForm): void {
    this.submitted.set(true);
    this.error.set('');
    const missingFile = (['aadhaar', 'pan'] as DocKey[]).some(k => !this.has()[k] && !this.files[k]);
    if (form.invalid || missingFile || this.saving()) return;

    const body = new FormData();
    Object.entries(this.model).forEach(([k, v]) => v && body.append(k, v.trim()));
    Object.entries(this.files).forEach(([k, f]) => f && body.append(`${k}_file`, f));
    this.saving.set(true);
    this.api.POST(ApiRoutesConstants.HR_MY_ONBOARDING, body).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.done();
        this.toast.success('Profile completed.');
      },
      error: (err: any) => this.error.set((Object.values(err?.error?.errors ?? {})[0] as string[])?.[0] ?? err?.error?.message ?? 'Details were not saved.'),
    });
  }

  later(): void {
    this.ref.close();
  }

  private done(): void {
    this.auth.profileCompleted();
    this.ref.close(true);
  }
}
