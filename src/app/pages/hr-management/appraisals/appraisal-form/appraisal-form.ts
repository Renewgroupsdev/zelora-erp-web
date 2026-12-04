import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { PerformanceScorecard } from '../performance-scorecard/performance-scorecard';
import Swal from 'sweetalert2';
import { finalize } from 'rxjs';
import { HrService } from '../../../../shared/common-services/hr.service';
import { BonusType, EmployeePerformance, salaryBreakup } from '../../../../shared/models/hr.model';
import { monthKey } from '../../../../shared/utils/format.util';

/** Suggested increment % per rating - HR can override. */
const INCREMENT_BY_RATING: Record<number, number> = { 1: 0, 2: 3, 3: 6, 4: 10, 5: 15 };

@Component({
  selector: 'app-appraisal-form',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, PerformanceScorecard],
  templateUrl: './appraisal-form.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', './appraisal-form.scss'],
})
export class AppraisalForm {
  private readonly dialogRef = inject(MatDialogRef<AppraisalForm>);
  readonly hr = inject(HrService);
  readonly bonusTypes: BonusType[] = ['Performance', 'Festival', 'Retention', 'Referral', 'Joining'];
  readonly year = new Date().getFullYear();
  readonly submitted = signal(false);
  readonly saving = signal(false);

  readonly empId = signal(this.hr.defaultEmployeeId());

  /** The employee's tasks for the chosen cycle and the rating / KPI they suggest (read from Task & Tracker). */
  readonly perf = signal<EmployeePerformance | null>(null);
  readonly perfLoading = signal(false);
  readonly perfError = signal<string | null>(null);
  /** Once the reviewer sets the rating / KPI by hand, a reload of the tasks no longer overwrites them. */
  private edited = false;
  private perfRequest = 0;
  readonly employee = computed(() => this.hr.employee(this.empId()));
  readonly currentGross = computed(() => (this.employee() ? salaryBreakup(this.employee()!.salary).gross : 0));

  cycle = `FY ${this.year - 1}-${String(this.year).slice(2)}`;
  rating = 3;
  kpiScore = 75;
  incrementPercent = INCREMENT_BY_RATING[3];
  effectiveFrom = `${this.year}-04-01`;
  strengths = '';
  improvements = '';
  reviewer = this.hr.userName;
  withBonus = false;
  bonusType: BonusType = 'Performance';
  bonusAmount = 0;
  bonusMonth = monthKey();

  constructor() {
    this.loadPerformance();
    // The employee list can still be loading when the dialog opens: (re)load it and pick the first employee once it arrives.
    this.hr.loadEmployees().subscribe({
      next: () => {
        if (!this.empId() && this.hr.defaultEmployeeId()) this.onEmployee(this.hr.defaultEmployeeId());
      },
      error: () => undefined,
    });
  }

  onEmployee(id: string): void {
    this.empId.set(id);
    this.edited = false;
    this.loadPerformance();
  }

  onCycle(cycle: string): void {
    this.cycle = cycle;
    this.edited = false;
    this.loadPerformance();
  }

  /** Reads the employee's tasks for the cycle and, unless the rating was set by hand, pre-fills the suggested rating / KPI. */
  loadPerformance(): void {
    const id = this.empId();
    if (!id) { this.perf.set(null); return; }
    const request = ++this.perfRequest;
    this.perfLoading.set(true);
    this.perfError.set(null);
    this.hr.employeePerformance(id, this.cycle).subscribe({
      next: p => {
        if (request !== this.perfRequest) return;
        this.perfLoading.set(false);
        this.perf.set(p);
        if (!this.edited) this.useSuggested();
      },
      error: err => {
        if (request !== this.perfRequest) return;
        this.perfLoading.set(false);
        this.perf.set(null);
        this.perfError.set(err?.error?.message ?? 'Could not read the employee\'s tasks.');
      },
    });
  }

  /** Applies the rating / KPI the tasks suggest (the increment follows the rating, as before). */
  useSuggested(): void {
    const p = this.perf();
    if (!p || p.suggested_rating === null || p.kpi === null) return;
    this.rating = p.suggested_rating;
    this.kpiScore = p.kpi;
    this.incrementPercent = INCREMENT_BY_RATING[p.suggested_rating];
    // strengths / areas of improvement start from what the tasks say, never over text already typed
    if (!this.strengths.trim() && p.insights?.strengths.length) this.strengths = p.insights.strengths.join(' ').slice(0, 255);
    if (!this.improvements.trim() && p.insights?.improvements.length) this.improvements = p.insights.improvements.join(' ').slice(0, 255);
    this.edited = false;
  }

  setRating(r: number): void {
    this.rating = r;
    this.edited = true;
    this.incrementPercent = INCREMENT_BY_RATING[r];
  }

  /** Marks the rating / KPI as set by hand (the KPI box). */
  markEdited(): void {
    this.edited = true;
  }

  newGross(): number {
    return Math.round(this.currentGross() * (1 + (Number(this.incrementPercent) || 0) / 100));
  }

  error(): string | null {
    if (!this.empId()) return 'Select an employee.';
    if (this.kpiScore < 0 || this.kpiScore > 100) return 'KPI score must be 0-100.';
    if (this.incrementPercent < 0 || this.incrementPercent > 100) return 'Increment must be 0-100%.';
    if (this.withBonus && !(this.bonusAmount > 0)) return 'Enter the bonus amount.';
    return null;
  }

  save(): void {
    this.submitted.set(true);
    if (this.error() || this.saving()) return;
    this.saving.set(true);
    this.hr.createAppraisal({
      empId: this.empId(), cycle: this.cycle, rating: this.rating, kpiScore: Number(this.kpiScore),
      strengths: this.strengths.trim(), improvements: this.improvements.trim(), reviewer: this.reviewer,
      incrementPercent: Number(this.incrementPercent), effectiveFrom: this.effectiveFrom,
      bonus: this.withBonus ? { type: this.bonusType, amount: Number(this.bonusAmount), payMonth: this.bonusMonth } : null,
    }).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.dialogRef.close(true);
        Swal.fire({ icon: 'success', title: 'Appraisal submitted successfully', text: 'It was sent for approval - admin, HR and the branch / franchise head are alerted.', confirmButtonColor: '#6C63FF' });
      },
      error: err => Swal.fire({ icon: 'error', title: 'Could not save the appraisal', text: err?.error?.message ?? 'Please try again.', confirmButtonColor: '#6C63FF' }),
    });
  }

  close(): void {
    this.dialogRef.close();
  }
}
