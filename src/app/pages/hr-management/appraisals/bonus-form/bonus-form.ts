import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import Swal from 'sweetalert2';
import { finalize } from 'rxjs';
import { HrService } from '../../../../shared/common-services/hr.service';
import { BonusType, salaryBreakup } from '../../../../shared/models/hr.model';
import { monthKey, monthLabel } from '../../../../shared/utils/format.util';

interface TypeInfo { type: BonusType; icon: string; hint: string; reason: string; percents: number[] }

/** Each type pre-fills a reason and offers amounts as a share of one month's gross: HR picks a chip or types an amount. */
const TYPES: TypeInfo[] = [
  { type: 'Performance', icon: 'bi-graph-up-arrow', hint: 'Reward for results', reason: 'Performance bonus', percents: [25, 50, 100] },
  { type: 'Festival', icon: 'bi-stars', hint: 'Diwali, Pongal, Eid...', reason: 'Festival bonus', percents: [10, 25, 50] },
  { type: 'Retention', icon: 'bi-shield-check', hint: 'Keep a key person', reason: 'Retention bonus', percents: [50, 100, 150] },
  { type: 'Referral', icon: 'bi-people', hint: 'Brought in a hire', reason: 'Referral bonus', percents: [10, 25, 50] },
  { type: 'Joining', icon: 'bi-door-open', hint: 'New joiner welcome', reason: 'Joining bonus', percents: [25, 50, 100] },
];

/** Above this share of the monthly gross the reviewer is warned (it is still allowed). */
const HIGH_SHARE = 200;

@Component({
  selector: 'app-bonus-form',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule],
  templateUrl: './bonus-form.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', './bonus-form.scss'],
})
export class BonusForm {
  private readonly dialogRef = inject(MatDialogRef<BonusForm>);
  readonly hr = inject(HrService);
  readonly types = TYPES;
  readonly submitted = signal(false);
  readonly saving = signal(false);

  readonly empId = signal(this.hr.defaultEmployeeId());

  constructor() {
    // The employee list can still be loading when the dialog opens: (re)load it and pick the first employee once it arrives.
    this.hr.loadEmployees().subscribe({
      next: () => { if (!this.empId()) this.empId.set(this.hr.defaultEmployeeId()); },
      error: () => undefined,
    });
  }
  readonly type = signal<BonusType>('Performance');
  readonly amount = signal<number>(0);
  readonly payMonth = signal(monthKey());
  readonly reason = signal(TYPES[0].reason);
  private reasonEdited = false;

  readonly employee = computed(() => this.hr.employee(this.empId()));
  readonly gross = computed(() => (this.employee() ? salaryBreakup(this.employee()!.salary).gross : 0));
  readonly typeInfo = computed(() => TYPES.find(t => t.type === this.type())!);
  /** The suggested amounts in rupees for the chosen type. */
  readonly presets = computed(() => this.typeInfo().percents.map(p => ({ percent: p, value: Math.round((this.gross() * p) / 100) })));
  readonly share = computed(() => (this.gross() > 0 ? Math.round((this.amount() / this.gross()) * 100) : 0));
  readonly tooHigh = computed(() => this.share() > HIGH_SHARE);
  /** Bonuses the employee already has for the same payroll month (not rejected): a likely double entry. */
  readonly sameMonth = computed(() =>
    this.hr.bonuses().filter(b => b.empId === this.empId() && b.payMonth === this.payMonth() && b.status !== 'Rejected'));
  readonly sameMonthTotal = computed(() => this.sameMonth().reduce((s, b) => s + b.amount, 0));
  readonly monthText = computed(() => (this.payMonth() ? monthLabel(this.payMonth()) : ''));

  setType(t: BonusType): void {
    this.type.set(t);
    if (!this.reasonEdited) this.reason.set(this.typeInfo().reason);
  }

  setReason(v: string): void {
    this.reason.set(v);
    this.reasonEdited = true;
  }

  error(): string | null {
    if (!this.empId()) return 'Select an employee.';
    if (!(Number(this.amount()) > 0)) return 'Enter the bonus amount.';
    if (!this.payMonth()) return 'Choose the payroll month.';
    return null;
  }

  save(): void {
    this.submitted.set(true);
    if (this.error() || this.saving()) return;
    this.saving.set(true);
    this.hr.addBonus({
      empId: this.empId(), type: this.type(), amount: Number(this.amount()), payMonth: this.payMonth(),
      reason: this.reason().trim() || `${this.type()} bonus`,
    }).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.dialogRef.close(true);
        Swal.fire({ icon: 'success', title: 'Bonus submitted successfully', text: 'It was sent for approval - admin, HR and the branch / franchise head are alerted.', confirmButtonColor: '#6C63FF' });
      },
      error: err => Swal.fire({ icon: 'error', title: 'Could not add the bonus', text: err?.error?.message ?? 'Please try again.', confirmButtonColor: '#6C63FF' }),
    });
  }

  close(): void {
    this.dialogRef.close();
  }
}
