import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import Swal from 'sweetalert2';
import { finalize } from 'rxjs';
import { HrService } from '../../../../shared/common-services/hr.service';
import { displayDate } from '../../../../shared/utils/format.util';

/**
 * Full view of one leave / permission request: who, what, when, and where it stands.
 * HR approves or rejects from here (same look as the appraisal and bonus reviews); anyone else just reads it.
 */
@Component({
  selector: 'app-leave-review',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule],
  templateUrl: './leave-review.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', '../../appraisals/appraisal-review/appraisal-review.scss', './leave-review.scss'],
})
export class LeaveReview {
  private readonly dialogRef = inject(MatDialogRef<LeaveReview>);
  private readonly data = inject<{ id: string }>(MAT_DIALOG_DATA);
  readonly hr = inject(HrService);

  readonly req = computed(() => this.hr.leaves().find(l => l.id === this.data.id) ?? null);
  readonly isLeave = computed(() => this.req()?.kind === 'Leave');
  readonly canApprove = computed(() => !!this.req() && this.req()!.status === 'Pending' && this.hr.canApprove());
  /** CSS class of the status pill (shared with the appraisal review). */
  readonly statusClass = computed(() => {
    const s = this.req()?.status;
    return s === 'Pending' ? 'draft' : (s ?? '').toLowerCase();
  });

  readonly days = computed(() => (this.req() ? this.hr.leaveDays(this.req()!) : 0));
  /** "20 Nov 2026 to 21 Nov 2026" for a leave, "20 Nov 2026, 10:00 to 12:00" for a permission. */
  readonly period = computed(() => {
    const r = this.req();
    if (!r) return '';
    if (r.kind === 'Permission') return `${displayDate(r.fromDate)}, ${r.fromTime ?? ''} to ${r.toTime ?? ''}`;
    return r.fromDate === r.toDate ? displayDate(r.fromDate) : `${displayDate(r.fromDate)} to ${displayDate(r.toDate)}`;
  });
  readonly duration = computed(() => {
    const r = this.req();
    if (!r) return '';
    if (r.kind === 'Leave') return `${this.days()} day${this.days() === 1 ? '' : 's'}${r.halfDay ? ' (half day)' : ''}`;
    if (!r.fromTime || !r.toTime) return '-';
    const [fh, fm] = r.fromTime.split(':').map(Number);
    const [th, tm] = r.toTime.split(':').map(Number);
    return `${((th * 60 + tm - fh * 60 - fm) / 60).toFixed(1)} hours`;
  });

  /** Applied -> HR decision -> reflected on attendance and payroll. */
  readonly steps = computed(() => {
    const r = this.req();
    if (!r) return [];
    const rejected = r.status === 'Rejected';
    const decided = r.status !== 'Pending';
    const approved = r.status === 'Approved';
    return [
      { icon: 'bi-send-fill', label: 'Applied', done: true, bad: false, at: r.appliedAt as string | undefined, note: r.kind === 'Leave' ? 'Leave request' : 'Permission request' },
      { icon: 'bi-shield-check', label: rejected ? 'Rejected by HR' : 'Approved by HR', done: decided, bad: rejected, at: r.reviewedAt, note: [r.reviewedBy ? `by ${r.reviewedBy}` : '', r.reviewRemarks].filter(Boolean).join(' · ') || (decided ? '' : 'Waiting for HR') },
      { icon: 'bi-calendar2-check', label: 'On attendance', done: approved, bad: false, at: undefined as string | undefined, note: approved ? (r.kind === 'Leave' ? 'Shown on attendance and payroll' : 'Shown on attendance') : '' },
    ];
  });

  /** Index of the first unfinished step (-1 when all done or rejected); drives the pulse. */
  readonly activeIdx = computed(() => {
    const s = this.steps();
    return s.some(x => x.bad) ? -1 : s.findIndex(x => !x.done);
  });
  /** Share of the track that is filled, 0-100. */
  readonly progress = computed(() => {
    const s = this.steps();
    const lastDone = s.reduce((n, x, i) => (x.done && !x.bad ? i : n), 0);
    return s.length < 2 ? 0 : (lastDone / (s.length - 1)) * 100;
  });

  readonly busy = signal(false);
  readonly formError = signal<string | null>(null);
  remarks = '';

  approve(): void {
    this.act(true, 'Request approved');
  }

  reject(): void {
    if (!this.remarks.trim()) { this.formError.set('Write why it is rejected, so the employee knows.'); return; }
    this.act(false, 'Request rejected');
  }

  private act(approve: boolean, message: string): void {
    if (this.busy()) return;
    this.formError.set(null);
    this.busy.set(true);
    this.hr.reviewLeave(this.data.id, approve, this.remarks.trim()).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: message, showConfirmButton: false, timer: 3000 });
        this.dialogRef.close(true);
      },
      error: err => this.formError.set(err?.error?.message ?? 'The action failed. Please try again.'),
    });
  }

  close(): void {
    this.dialogRef.close();
  }
}
