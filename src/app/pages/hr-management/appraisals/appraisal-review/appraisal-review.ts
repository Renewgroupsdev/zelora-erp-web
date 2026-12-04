import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import Swal from 'sweetalert2';
import { Observable, finalize } from 'rxjs';
import { HrService } from '../../../../shared/common-services/hr.service';
import { EmployeePerformance } from '../../../../shared/models/hr.model';
import { PerformanceScorecard } from '../performance-scorecard/performance-scorecard';

const GRADES = ['', 'Needs improvement', 'Below expectations', 'Meets expectations', 'Exceeds expectations', 'Outstanding'];

/**
 * Full view of one appraisal: who, the request as submitted, the task scorecard for its cycle (read again now, with the snapshot
 * taken at submission for comparison), the rating against what the tasks suggest, salary impact, bonus and the approval trail.
 * The admin approves / rejects from here, HR releases from here; anyone else just reads it.
 */
@Component({
  selector: 'app-appraisal-review',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, PerformanceScorecard],
  templateUrl: './appraisal-review.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', './appraisal-review.scss'],
})
export class AppraisalReview {
  private readonly dialogRef = inject(MatDialogRef<AppraisalReview>);
  private readonly data = inject<{ id: string }>(MAT_DIALOG_DATA);
  readonly hr = inject(HrService);

  readonly appraisal = computed(() => this.hr.appraisals().find(a => a.id === this.data.id) ?? null);
  readonly bonuses = computed(() => this.hr.bonuses().filter(b => b.appraisalId === this.data.id));
  readonly bonusTotal = computed(() => this.bonuses().reduce((s, b) => s + b.amount, 0));

  readonly live = signal<EmployeePerformance | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);
  readonly formError = signal<string | null>(null);
  remarks = '';

  /** The scorecard to show: the one read now, else the snapshot saved when the request was submitted. */
  readonly perf = computed<EmployeePerformance | null>(() => {
    const snap = this.appraisal()?.taskSummary;
    return this.live() ?? (snap?.summary ? ({ cycle: this.appraisal()!.cycle, from: '', to: '', range_label: snap.range, kpi: null, suggested_rating: null, tasks: [], ...snap } as EmployeePerformance) : null);
  });

  readonly canApprove = computed(() => this.appraisal()?.status === 'Draft' && this.hr.canApproveAppraisal());
  readonly canRelease = computed(() => this.appraisal()?.status === 'Approved' && this.hr.canReleaseAppraisal());

  /** The rating given against what the tasks suggest: the reviewer sees a large gap at once. */
  readonly ratingGap = computed(() => {
    const a = this.appraisal();
    const suggested = this.live()?.suggested_rating ?? a?.selfRating ?? null;
    if (!a || suggested === null) return null;
    const gap = a.rating - suggested;
    return {
      suggested, gap,
      text: gap === 0 ? 'Matches what the tasks suggest.'
        : gap > 0 ? `${gap} star${gap === 1 ? '' : 's'} above what the tasks suggest. Check the strengths justify it.`
        : `${-gap} star${gap === -1 ? '' : 's'} below what the tasks suggest.`,
      tone: Math.abs(gap) >= 2 ? 'bad' : gap === 0 ? 'ok' : 'warn',
    };
  });

  /** Submitted -> admin decision -> HR release, with who / when where known. */
  readonly steps = computed(() => {
    const a = this.appraisal();
    if (!a) return [];
    const rejected = a.status === 'Rejected';
    return [
      { icon: 'bi-send-fill', label: 'Submitted', done: true, at: a.createdAt, note: `${a.cycle} · by ${a.reviewer || 'the employee'}` },
      { icon: 'bi-shield-check', label: rejected ? 'Rejected by admin' : 'Approved by admin', done: a.status !== 'Draft', bad: rejected, at: a.approvedAt, note: a.approvalRemarks || (a.status === 'Draft' ? 'Waiting for the admin' : '') },
      { icon: 'bi-wallet2', label: 'Released by HR', done: a.status === 'Released', at: a.releasedAt, note: a.status === 'Approved' ? 'Waiting for HR' : a.status === 'Released' ? 'Salary revised' : '' },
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

  readonly grade = (r: number) => GRADES[r] ?? '';

  constructor() {
    const a = this.appraisal();
    if (!a) { this.loading.set(false); this.error.set('This appraisal is no longer in the list. Refresh the page.'); return; }
    this.hr.employeePerformance(a.empId, a.cycle).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: p => this.live.set(p),
      error: err => this.error.set(err?.error?.message ?? 'Could not read the tasks for this cycle; showing what was saved with the request.'),
    });
  }

  approve(): void {
    this.act(this.hr.approveAppraisal(this.data.id, this.remarks.trim()), 'Appraisal approved. HR can release it now.');
  }

  reject(): void {
    if (!this.remarks.trim()) { this.formError.set('Write why it is rejected, so the employee knows what to change.'); return; }
    this.act(this.hr.rejectAppraisal(this.data.id, this.remarks.trim()), 'Appraisal rejected');
  }

  async release(): Promise<void> {
    const a = this.appraisal()!;
    const ok = await Swal.fire({
      icon: 'question', title: 'Release this appraisal?',
      text: `The salary moves to ₹${a.newMonthlyGross.toLocaleString('en-IN')} a month from ${a.effectiveFrom}${this.bonusTotal() ? ` and the ₹${this.bonusTotal().toLocaleString('en-IN')} bonus goes to payroll` : ''}.`,
      showCancelButton: true, confirmButtonText: 'Release', confirmButtonColor: '#0f9d58',
    });
    if (ok.isConfirmed) this.act(this.hr.releaseAppraisal(this.data.id), 'Appraisal released and salary revised');
  }

  private act(source: Observable<unknown>, message: string): void {
    if (this.busy()) return;
    this.formError.set(null);
    this.busy.set(true);
    source.pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        Swal.fire({ icon: 'success', title: message, text: 'Admin, HR and the branch / franchise head were alerted.', confirmButtonColor: '#6C63FF' });
        this.dialogRef.close(true);
      },
      error: err => this.formError.set(err?.error?.message ?? 'The action failed. Please try again.'),
    });
  }

  letter(): void {
    this.hr.openAppraisalLetter(this.data.id);
  }

  close(): void {
    this.dialogRef.close();
  }
}
