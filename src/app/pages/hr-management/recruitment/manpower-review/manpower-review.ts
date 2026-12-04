import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { finalize } from 'rxjs';
import { HrService } from '../../../../shared/common-services/hr.service';
import { displayDate } from '../../../../shared/utils/format.util';
import { hrSuccess } from '../../hr-alert';

/**
 * Full view of one manpower request for the approval step: what is asked, the budget, who asked and why.
 * HR approves (the job then goes to Indeed and LinkedIn) or rejects with a reason; anyone else just reads it.
 * Same look as the leave / notice / appraisal reviews.
 */
@Component({
  selector: 'app-manpower-review',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule],
  templateUrl: './manpower-review.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', '../../appraisals/appraisal-review/appraisal-review.scss', './manpower-review.scss'],
})
export class ManpowerReview {
  private readonly dialogRef = inject(MatDialogRef<ManpowerReview>);
  private readonly data = inject<{ id: string }>(MAT_DIALOG_DATA);
  readonly hr = inject(HrService);

  readonly req = computed(() => this.hr.manpower().find(m => m.id === this.data.id) ?? null);
  readonly canApprove = computed(() => this.req()?.status === 'Pending' && this.hr.canApprove());
  /** CSS class of the status pill (shared with the appraisal review). */
  readonly statusClass = computed(() => {
    const s = this.req()?.status;
    return s === 'Pending' ? 'draft' : (s ?? '').toLowerCase();
  });
  readonly skills = computed(() => (this.req()?.skills ?? '').split(',').map(s => s.trim()).filter(Boolean));
  readonly monthlyTotal = computed(() => (this.req()?.budgetMax ?? 0) * (this.req()?.positions ?? 0));
  readonly requiredBy = computed(() => (this.req()?.requiredBy ? displayDate(this.req()!.requiredBy!) : 'Not set'));

  /** Requested -> HR decision -> vacancy open on the job portals. */
  readonly steps = computed(() => {
    const r = this.req();
    if (!r) return [];
    const rejected = r.status === 'Rejected';
    const decided = r.status !== 'Pending';
    const approved = r.status === 'Approved';
    return [
      { icon: 'bi-send-fill', label: 'Requested', done: true, bad: false, at: r.requestedAt as string | undefined, note: `by ${r.requestedBy}` },
      { icon: 'bi-shield-check', label: rejected ? 'Rejected by HR' : 'Budget approved by HR', done: decided, bad: rejected, at: undefined as string | undefined, note: [r.reviewedBy ? `by ${r.reviewedBy}` : '', r.reviewRemarks].filter(Boolean).join(' · ') || (decided ? '' : 'Waiting for HR') },
      { icon: 'bi-megaphone', label: 'Vacancy open', done: approved, bad: false, at: undefined as string | undefined, note: approved ? 'Posted to Indeed and LinkedIn; applicants load in Recruitment' : '' },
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

  approve(): void {
    this.act(true);
  }

  reject(): void {
    if (!this.remarks.trim()) { this.formError.set('Write why it is rejected, so the requester knows.'); return; }
    this.act(false);
  }

  private act(approve: boolean): void {
    if (this.busy()) return;
    this.formError.set(null);
    this.busy.set(true);
    this.hr.reviewManpower(this.data.id, approve, this.remarks.trim()).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        void hrSuccess(approve ? this.hr.lastManpowerMessage || 'Request approved - the vacancy is open.' : 'Request rejected.');
        this.dialogRef.close(true);
      },
      error: err => this.formError.set(err?.error?.message ?? 'The action failed. Please try again.'),
    });
  }

  close(): void {
    this.dialogRef.close();
  }
}
