import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../../../core/auth/auth.service';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import Swal from 'sweetalert2';
import { finalize } from 'rxjs';
import { HrService } from '../../../../shared/common-services/hr.service';
import { daysBetween, displayDate, isoDate } from '../../../../shared/utils/format.util';
import { hrSuccess } from '../../hr-alert';

/**
 * Full view of one notice (resignation) request, in the same look as the leave review.
 * Admin / super admin / HR approve or reject from here (approving puts the employee On Notice); anyone else just reads it.
 */
@Component({
  selector: 'app-notice-review',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule],
  templateUrl: './notice-review.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', '../../appraisals/appraisal-review/appraisal-review.scss', './notice-review.scss'],
})
export class NoticeReview {
  private readonly dialogRef = inject(MatDialogRef<NoticeReview>);
  private readonly data = inject<{ id: string }>(MAT_DIALOG_DATA);
  readonly hr = inject(HrService);
  private readonly auth = inject(AuthService);
  readonly displayDate = displayDate;

  readonly req = computed(() => this.hr.resignations().find(r => r.id === this.data.id) ?? null);
  readonly requestNo = computed(() => this.req()?.requestNo ?? '');
  /** BR-NP-... is a branch employee, FR-NP-... a franchise employee. */
  readonly isFranchise = computed(() => this.requestNo().startsWith('FR'));
  /** Days from today to the last working day (approved notices only). */
  readonly daysLeft = computed(() => {
    const r = this.req();
    return r ? daysBetween(isoDate(), r.lastWorkingDay) : null;
  });
  /** The relieving letter exists once the exit is settled. */
  readonly hasRelievingLetter = computed(() => this.req()?.exitStatus === 'Settled' && !!this.req()?.exitCaseId);
  readonly canApprove = computed(() => !!this.req() && this.req()!.status === 'Pending' && this.auth.hasActionAccess('approve-notice'));
  /** CSS class of the status pill (shared with the appraisal review). */
  readonly statusClass = computed(() => {
    const s = this.req()?.status;
    return s === 'Pending' ? 'draft' : (s ?? '').toLowerCase();
  });

  readonly period = computed(() => {
    const r = this.req();
    return r ? `${displayDate(r.resignationDate)} to ${displayDate(r.lastWorkingDay)}` : '';
  });
  readonly duration = computed(() => {
    const r = this.req();
    const days = r ? Math.max(0, daysBetween(r.resignationDate, r.lastWorkingDay)) : 0;
    return `${days} day${days === 1 ? '' : 's'}`;
  });

  /** Applied -> admin / HR decision -> employee On Notice. */
  readonly steps = computed(() => {
    const r = this.req();
    if (!r) return [];
    const rejected = r.status === 'Rejected';
    const decided = r.status !== 'Pending';
    const approved = r.status === 'Approved';
    return [
      { icon: 'bi-send-fill', label: 'Applied', done: true, bad: false, at: r.appliedAt as string | undefined, note: 'Notice request' },
      { icon: 'bi-shield-check', label: rejected ? 'Rejected' : 'Approved by Admin / HR', done: decided, bad: rejected, at: r.reviewedAt, note: [r.reviewedBy ? `by ${r.reviewedBy}` : '', r.reviewRemarks].filter(Boolean).join(' · ') || (decided ? '' : 'Waiting for approval') },
      { icon: 'bi-hourglass-split', label: 'On notice', done: approved, bad: false, at: undefined as string | undefined, note: approved ? (r.exitStatus === 'Settled' ? 'Relieved - settled' : `Last working day ${displayDate(r.lastWorkingDay)}`) : '' },
    ];
  });

  readonly activeIdx = computed(() => {
    const s = this.steps();
    return s.some(x => x.bad) ? -1 : s.findIndex(x => !x.done);
  });
  readonly progress = computed(() => {
    const s = this.steps();
    const lastDone = s.reduce((n, x, i) => (x.done && !x.bad ? i : n), 0);
    return s.length < 2 ? 0 : (lastDone / (s.length - 1)) * 100;
  });

  readonly busy = signal(false);
  readonly formError = signal<string | null>(null);
  remarks = '';
  /** The approver may shorten / extend the requested last working day (never before the resignation date). */
  lastWorkingDay = '';

  constructor() {
    this.lastWorkingDay = this.hr.resignations().find(r => r.id === this.data.id)?.lastWorkingDay ?? '';
  }

  approve(): void {
    const r = this.req();
    if (r && this.lastWorkingDay && this.lastWorkingDay < r.resignationDate) { this.formError.set('Last working day cannot be before the notice date.'); return; }
    this.act(true, 'Notice approved - employee is On Notice');
  }

  reject(): void {
    if (!this.remarks.trim()) { this.formError.set('Write why it is rejected, so the employee knows.'); return; }
    this.act(false, 'Notice rejected');
  }

  viewRelievingLetter(): void {
    const id = this.req()?.exitCaseId;
    if (id) this.hr.viewRelievingLetter(id);
  }

  viewLetter(): void {
    this.hr.viewResignationLetter(this.data.id);
  }

  private act(approve: boolean, message: string): void {
    if (this.busy()) return;
    this.formError.set(null);
    this.busy.set(true);
    this.hr.reviewResignation(this.data.id, { approve, lastWorkingDay: approve ? this.lastWorkingDay || undefined : undefined, remarks: this.remarks.trim() || undefined })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: () => {
          hrSuccess(message);
          this.dialogRef.close(true);
        },
        error: err => this.formError.set(err?.error?.message ?? 'The action failed. Please try again.'),
      });
  }

  close(): void {
    this.dialogRef.close();
  }
}
