import { CommonModule } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import Swal from 'sweetalert2';
import { finalize } from 'rxjs';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { HrService } from '../../../../shared/common-services/hr.service';
import { addDays, daysBetween, isoDate } from '../../../../shared/utils/format.util';

/** Apply a notice (resignation): goes to the branch head, admin, super admin and HR for approval; approval puts the employee On Notice. */
@Component({
  selector: 'app-notice-form',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule],
  templateUrl: './notice-form.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', './notice-form.scss'],
})
export class NoticeForm {
  private readonly dialogRef = inject(MatDialogRef<NoticeForm>);
  readonly hr = inject(HrService);

  readonly today = isoDate();
  readonly submitted = signal(false);
  readonly saving = signal(false);
  /** Approvers (admin / super admin / HR) may file on behalf of an employee; everyone else files their own. */
  readonly canPickEmployee = this.hr.canPickEmployee;

  /** The notice period is compulsory: the last working day cannot be earlier than this many days after the resignation date. */
  readonly noticeDaysRequired = 30;
  readonly maxLetterBytes = 2 * 1024 * 1024;

  empId = this.hr.canPickEmployee() ? '' : this.hr.defaultEmployeeId();

  constructor() {
    // The employee list can still be loading when the dialog opens: (re)load it; a non-approver is fixed to their own record.
    this.hr.loadEmployees().subscribe({
      next: () => { if (!this.empId && !this.canPickEmployee()) this.empId = this.hr.defaultEmployeeId(); },
      error: () => undefined,
    });
  }
  resignationDate = this.today;
  lastWorkingDay = addDays(this.today, this.noticeDaysRequired);
  reason = '';
  letter: File | null = null;
  /** The uploaded file's name without ".pdf" - editable; the file is renamed to it on submit. */
  letterName = '';
  readonly letterError = signal<string | null>(null);

  noticeDays(): number {
    return Math.max(0, daysBetween(this.resignationDate, this.lastWorkingDay));
  }

  /** Earliest allowed last working day. */
  minLastWorkingDay(): string {
    return this.resignationDate ? addDays(this.resignationDate, this.noticeDaysRequired) : this.today;
  }

  onResignationDateChange(): void {
    if (this.resignationDate && this.lastWorkingDay < this.minLastWorkingDay()) this.lastWorkingDay = this.minLastWorkingDay();
  }

  onLetterSelected(input: HTMLInputElement): void {
    const file = input.files?.[0] ?? null;
    this.letterError.set(null);
    this.letter = null;
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) this.letterError.set('Only a PDF file is allowed.');
    else if (file.size > this.maxLetterBytes) this.letterError.set('The PDF must be 2 MB or smaller.');
    else {
      this.letter = file;
      this.letterName = file.name.replace(/\.pdf$/i, '');
    }
    if (!this.letter) input.value = '';
  }

  removeLetter(input: HTMLInputElement): void {
    this.letter = null;
    this.letterName = '';
    this.letterError.set(null);
    input.value = '';
  }

  /** The name to store: trimmed, without characters a file name cannot hold, always ending in .pdf. */
  private finalLetterName(): string {
    const base = this.letterName.replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 100);
    return `${base}.pdf`;
  }

  error(): string | null {
    if (this.canPickEmployee() && !this.empId) return 'Select an employee.';
    if (!this.resignationDate) return 'Choose the resignation date.';
    if (!this.lastWorkingDay || this.lastWorkingDay < this.minLastWorkingDay()) return `A ${this.noticeDaysRequired}-day notice period is compulsory - last working day cannot be before ${this.minLastWorkingDay()}.`;
    if (!this.reason.trim()) return 'Give a reason.';
    if (this.letterError()) return this.letterError();
    if (!this.letter) return 'Upload your resignation letter (PDF, up to 2 MB).';
    if (this.finalLetterName() === '.pdf') return 'Give the file a name.';
    return null;
  }

  save(): void {
    this.submitted.set(true);
    if (this.error() || this.saving()) return;
    this.saving.set(true);
    this.hr.requestResignation({
      empId: this.canPickEmployee() && this.empId ? this.empId : undefined,
      resignationDate: this.resignationDate,
      lastWorkingDay: this.lastWorkingDay,
      reason: this.reason.trim(),
      letter: new File([this.letter!], this.finalLetterName(), { type: 'application/pdf' }),
    }).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.dialogRef.close(true);
        Swal.fire({ icon: 'success', title: 'Notice submitted successfully', text: 'Your notice was sent to your branch head, admin and HR for approval.', confirmButtonColor: '#6C63FF' });
      },
      error: err => Swal.fire({ icon: 'error', title: 'Could not submit the notice', text: err?.error?.message ?? 'Please try again.', confirmButtonColor: '#6C63FF' }),
    });
  }

  close(): void {
    this.dialogRef.close();
  }
}
