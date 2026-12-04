import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import Swal from 'sweetalert2';
import { HrService, NewManpowerInput } from '../../../../shared/common-services/hr.service';
import { isoDate } from '../../../../shared/utils/format.util';

/** Skill suggestions per department (lower case); anything else gets the general list. */
const SKILL_HINTS: Record<string, string[]> = {
  'tele calling': ['Telecalling', 'Lead follow-up', 'CRM', 'Hindi / Tamil / English', 'Objection handling', 'Appointment booking'],
  clinical: ['Patient care', 'Hair transplant assistance', 'Laser treatments', 'Sterilization & hygiene', 'Skin analysis', 'Consultation support'],
  'front office': ['Reception handling', 'Appointment scheduling', 'Billing', 'Customer handling', 'MS Office', 'Communication'],
  operations: ['Team management', 'Branch operations', 'Inventory control', 'Reporting', 'Problem solving'],
  marketing: ['Digital marketing', 'SEO', 'Meta Ads', 'Content creation', 'Google Analytics'],
  hr: ['Recruitment', 'Payroll', 'Employee relations', 'HRMS', 'Labour compliance'],
  accounts: ['Tally', 'GST', 'Billing', 'Reconciliation', 'MS Excel'],
  'customer support': ['Customer handling', 'Complaint resolution', 'CRM', 'Communication', 'Ticketing tools'],
  default: ['Communication', 'Customer handling', 'MS Office', 'Team work', 'Time management'],
};

/** Branch / department head raises a vacancy with its salary budget; HR approves it into an open vacancy. */
@Component({
  selector: 'app-manpower-form',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule],
  templateUrl: './manpower-form.html',
  styleUrls: ['../../../../shared/styles/erp-dialog.scss', './manpower-form.scss'],
})
export class ManpowerForm {
  private readonly dialogRef = inject(MatDialogRef<ManpowerForm>);
  readonly hr = inject(HrService);
  /** Active departments (Settings -> Department Module). */
  get departments(): string[] {
    return this.hr.departments;
  }
  readonly today = isoDate();
  readonly submitted = signal(false);
  readonly saving = signal(false);

  model: NewManpowerInput = {
    branch: this.hr.branches[0] ?? '', department: this.hr.departments[0] ?? '', designation: '', positions: 1, employmentType: 'Full Time',
    experience: '1-3 years', budgetMin: 18000, budgetMax: 25000, skills: '', justification: '', replacementFor: '', requiredBy: null,
  };

  constructor() {
    // Fresh GET /departments/options each time the form opens; default to the first department once it has answered.
    this.hr.loadDepartments(true).subscribe(list => { if (!this.model.department && list.length) this.model.department = list[0]; this.onDepartment(); });
    // Default to the first branch once GET /branches/options has answered.
    this.hr.loadBranches().subscribe(list => { if (!this.model.branch && list.length) this.model.branch = list[0].name; });
  }

  // ---- Key skills: a chip per skill (stored as one comma-separated text, as the API expects) ----
  /** The skill being typed. */
  skillDraft = '';
  private readonly skillsText = signal('');
  readonly skillList = computed(() => this.skillsText().split(',').map(s => s.trim()).filter(Boolean));
  /** Quick-add suggestions that follow the chosen department (skills already added are left out). */
  readonly suggestions = computed(() => {
    const have = new Set(this.skillList().map(s => s.toLowerCase()));
    return (SKILL_HINTS[this.deptKey()] ?? SKILL_HINTS['default']).filter(s => !have.has(s.toLowerCase())).slice(0, 6);
  });
  private readonly deptKey = signal('');

  /** Enter / comma adds the typed skill; Backspace on an empty box removes the last chip. */
  onSkillKey(e: KeyboardEvent): void {
    if (e.key === ',') this.addSkill(e);
    else if (e.key === 'Backspace' && !this.skillDraft && this.skillList().length) this.removeSkill(this.skillList().at(-1)!);
  }

  addSkill(e?: Event, value?: string): void {
    e?.preventDefault();
    const raw = (value ?? this.skillDraft).split(',').map(s => s.trim()).filter(Boolean);
    this.skillDraft = '';
    if (!raw.length) return;
    const list = [...this.skillList()];
    for (const s of raw) if (!list.some(x => x.toLowerCase() === s.toLowerCase())) list.push(s);
    this.setSkills(list);
  }

  removeSkill(skill: string): void {
    this.setSkills(this.skillList().filter(s => s !== skill));
  }

  private setSkills(list: string[]): void {
    let text = list.join(', ');
    while (text.length > 255) text = list.splice(-1) && list.join(', '); // the API keeps up to 255 characters
    this.model.skills = text;
    this.skillsText.set(text);
  }

  /** The department changed: the suggestions follow it. */
  onDepartment(): void {
    this.deptKey.set((this.model.department ?? '').toLowerCase());
  }

  monthlyBudget(): number {
    return (Number(this.model.budgetMax) || 0) * (Number(this.model.positions) || 0);
  }

  budgetError(): boolean {
    return Number(this.model.budgetMax) < Number(this.model.budgetMin);
  }

  save(form: NgForm): void {
    this.submitted.set(true);
    if (form.invalid || this.budgetError()) return;
    this.addSkill(); // a skill still typed in the box is kept
    this.saving.set(true);
    this.hr.createManpower({ ...this.model, positions: Number(this.model.positions), budgetMin: Number(this.model.budgetMin), budgetMax: Number(this.model.budgetMax) }).subscribe({
      next: () => this.dialogRef.close(true),
      error: err => {
        this.saving.set(false);
        Swal.fire({ icon: 'error', title: 'Could not submit the request', text: err?.error?.message ?? 'Please try again.', confirmButtonColor: '#6C63FF' });
      },
    });
  }

  close(): void {
    this.dialogRef.close();
  }
}
