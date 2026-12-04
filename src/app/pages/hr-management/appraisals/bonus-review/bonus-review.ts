import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import Swal from 'sweetalert2';
import { Observable, finalize } from 'rxjs';
import { HrService } from '../../../../shared/common-services/hr.service';
import { salaryBreakup } from '../../../../shared/models/hr.model';
import { monthLabel } from '../../../../shared/utils/format.util';

const TYPE_ICON: Record<string, string> = {
  Performance: 'bi-graph-up-arrow', Festival: 'bi-stars', Retention: 'bi-shield-check', Referral: 'bi-people', Joining: 'bi-door-open',
};

/**
 * Full view of one bonus: who, how much and when it is paid, and where it stands (admin approval, then HR release).
 * The admin approves / rejects from here, HR releases from here; anyone else just reads it.
 * A bonus raised with an appraisal follows that appraisal, so it is read-only here.
 */
@Component({
  selector: 'app-bonus-review',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule],
  templateUrl: './bonus-review.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', '../appraisal-review/appraisal-review.scss', './bonus-review.scss'],
})
export class BonusReview {
  private readonly dialogRef = inject(MatDialogRef<BonusReview>);
  private readonly data = inject<{ id: string }>(MAT_DIALOG_DATA);
  readonly hr = inject(HrService);

  readonly bonus = computed(() => this.hr.bonuses().find(b => b.id === this.data.id) ?? null);
  readonly gross = computed(() => {
    const e = this.hr.employee(this.bonus()?.empId ?? '');
    return e ? salaryBreakup(e.salary).gross : 0;
  });
  readonly share = computed(() => (this.gross() > 0 ? Math.round((this.bonus()!.amount / this.gross()) * 100) : 0));
  readonly payMonthText = computed(() => monthLabel(this.bonus()?.payMonth ?? ''));
  readonly icon = computed(() => TYPE_ICON[this.bonus()?.type ?? ''] ?? 'bi-gift');

  readonly standalone = computed(() => !!this.bonus() && !this.bonus()!.appraisalId);
  readonly canApprove = computed(() => this.standalone() && this.bonus()!.status === 'Pending' && this.hr.canApproveAppraisal());
  readonly canRelease = computed(() => this.standalone() && this.bonus()!.status === 'Approved' && this.hr.canReleaseAppraisal());
  /** CSS class of the status pill (shared with the appraisal review). */
  readonly statusClass = computed(() => {
    const s = this.bonus()?.status;
    return s === 'Pending' ? 'draft' : s === 'Paid' ? 'released' : (s ?? '').toLowerCase();
  });

  readonly busy = signal(false);
  readonly formError = signal<string | null>(null);
  remarks = '';

  /** Submitted -> admin decision -> HR release -> paid with payroll. */
  readonly steps = computed(() => {
    const b = this.bonus();
    if (!b) return [];
    const rejected = b.status === 'Rejected';
    const decided = b.status !== 'Pending';
    const released = b.status === 'Released' || b.status === 'Paid';
    return [
      { icon: 'bi-send-fill', label: 'Submitted', done: true, bad: false, note: b.appraisalId ? 'With an appraisal' : 'Added by HR' },
      { icon: 'bi-shield-check', label: rejected ? 'Rejected by admin' : 'Approved by admin', done: decided, bad: rejected, note: b.reviewRemarks || (decided ? '' : 'Waiting for the admin') },
      { icon: 'bi-wallet2', label: 'Released by HR', done: released, bad: false, note: released ? 'Payroll pays it' : b.status === 'Approved' ? 'Waiting for HR' : '' },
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

  approve(): void {
    this.act(this.hr.reviewBonus(this.data.id, true, this.remarks.trim()), 'Bonus approved. HR can release it now.');
  }

  reject(): void {
    if (!this.remarks.trim()) { this.formError.set('Write why it is rejected, so HR knows what to change.'); return; }
    this.act(this.hr.reviewBonus(this.data.id, false, this.remarks.trim()), 'Bonus rejected');
  }

  async release(): Promise<void> {
    const b = this.bonus()!;
    const ok = await Swal.fire({
      icon: 'question', title: 'Release this bonus?',
      text: `₹${b.amount.toLocaleString('en-IN')} is paid with the payroll of ${this.payMonthText()}.`,
      showCancelButton: true, confirmButtonText: 'Release', confirmButtonColor: '#0f9d58',
    });
    if (ok.isConfirmed) this.act(this.hr.releaseBonus(this.data.id), 'Bonus released for payroll');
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

  close(): void {
    this.dialogRef.close();
  }
}
