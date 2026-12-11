import { UnitMultiSelect, UnitMultiOption } from '../../../../shared/components/unit-multi-select/unit-multi-select';
import { PhoneInput } from '../../../../shared/directives/phone-input.directive';
import { CommonModule } from '@angular/common';
import { Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { catchError, finalize, forkJoin, map, of, switchMap } from 'rxjs';
import { ToastService } from '../../../../shared/common-services/toast.service';
import { ApiDataService } from '../../../../core/http/api.service';
import { ApiRoutesConstants } from '../../../../shared/common-services/api-route-constants';
import { HrService, NewEmployeeInput } from '../../../../shared/common-services/hr.service';
import { EMPLOYEE_TYPES, Employee, KYC_ACCEPT, KYC_DOC_TYPES, KYC_MAX_BYTES, KycDocType, KycDocument, REFERRAL_SOURCES, kycNumberLabel, salaryBreakup, structureFromGross } from '../../../../shared/models/hr.model';
import { isoDate, uid } from '../../../../shared/utils/format.util';

/** Role slugs never offered as an employee's designation (system logins, not jobs). */
const HIDDEN_DESIGNATION_SLUGS = ['super_admin', 'admin'];

/**
 * The staff roles from the last load, kept for the session: the next time the form opens the Designation list is
 * filled at once (and refreshed in the background), instead of staying empty while the request runs.
 */
let designationCache: { name: string; slug?: string }[] | null = null;

/** Add / edit an employee: personal, job, statutory + bank and salary structure. */
@Component({
  selector: 'app-employee-form',
  standalone: true,
  imports: [PhoneInput, CommonModule, FormsModule, MatDialogModule, UnitMultiSelect],
  templateUrl: './employee-form.html',
  styleUrl: '../../../../shared/styles/erp-dialog.scss',
  styles: [`
    .desig-trigger{width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;cursor:pointer;
      padding:9px 12px 9px 38px;min-height:40px;font:inherit;color:var(--text-primary,#1f2937);background:var(--app-surface-bg,#fff);
      border:1px solid var(--border-soft-strong,#d1d5db);border-radius:10px;transition:border-color .15s,box-shadow .15s}
    .desig-trigger:hover{border-color:var(--primary-border-strong,var(--primary,#4f46e5))}
    .desig-trigger.open,.desig-trigger:focus-visible{outline:none;border-color:var(--primary,#4f46e5);box-shadow:0 0 0 3px var(--primary-soft,rgba(79,70,229,.15))}
    .desig-trigger.is-invalid{border-color:#dc3545}
    .desig-value{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .desig-value.placeholder{color:var(--text-muted,#9ca3af)}
    .desig-arrow{font-size:.8rem;color:var(--text-muted,#9ca3af);transition:transform .2s}
    .desig-trigger.open .desig-arrow{transform:rotate(180deg)}
    .desig-backdrop{position:fixed;inset:0;z-index:1050}
    .desig-panel{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:1051;background:var(--app-surface-bg,#fff);
      border:1px solid var(--border-soft-strong,#e5e7eb);border-radius:12px;box-shadow:0 12px 32px rgba(15,23,42,.18);overflow:hidden;animation:desigIn .12s ease-out}
    @keyframes desigIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
    .desig-search{position:relative;padding:10px;border-bottom:1px solid var(--border-soft-strong,#eef0f3)}
    .desig-search>i.bi-search{position:absolute;left:22px;top:50%;transform:translateY(-50%);color:var(--text-muted,#9ca3af)}
    .desig-search input{width:100%;padding:8px 30px 8px 34px;border:1px solid var(--border-soft-strong,#d1d5db);border-radius:8px;font:inherit;background:transparent;color:inherit}
    .desig-search input:focus{outline:none;border-color:var(--primary,#4f46e5);box-shadow:0 0 0 3px var(--primary-soft,rgba(79,70,229,.15))}
    .desig-clear{position:absolute;right:18px;top:50%;transform:translateY(-50%);border:0;background:none;color:var(--text-muted,#9ca3af);cursor:pointer;padding:4px}
    .desig-list{max-height:260px;overflow-y:auto;padding:6px;scrollbar-width:thin}
    .desig-opt{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px;cursor:pointer;font-size:.9rem}
    .desig-opt.active{background:var(--primary-soft,rgba(79,70,229,.08))}
    .desig-opt.selected{color:var(--primary,#4f46e5);font-weight:600}
    .desig-avatar{flex:none;width:26px;height:26px;border-radius:50%;display:grid;place-items:center;font-size:.75rem;font-weight:600;
      background:var(--primary-soft,rgba(79,70,229,.12));color:var(--primary,#4f46e5)}
    .desig-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .desig-check{color:var(--primary,#4f46e5)}
    .desig-empty{padding:22px 12px;text-align:center;color:var(--text-muted,#9ca3af);font-size:.88rem}
    .desig-foot{padding:6px 12px;font-size:.75rem;color:var(--text-muted,#9ca3af);border-top:1px solid var(--border-soft-strong,#eef0f3);background:rgba(127,127,127,.04)}
  `],
})
export class EmployeeForm implements OnInit {
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);
  private readonly dialogRef = inject(MatDialogRef<EmployeeForm>);
  /** `branch` pre-selects the branch when adding from Branch Management. */
  private readonly data = inject<{ employee: Employee | null; candidateId?: string; branch?: string }>(MAT_DIALOG_DATA);
  readonly hr = inject(HrService);

  /** Active departments (Settings -> Department Module); the employee's own stays selectable if it was deactivated since. */
  get departments(): string[] {
    const names = this.hr.departments;
    const current = this.model.department;
    return current && !names.includes(current) ? [...names, current] : names;
  }

  constructor() {
    // Fresh GET /departments/options every time the form opens (departments can be added in Settings meanwhile); a new
    // employee defaults to the first one once it has answered.
    this.hr.loadDepartments(true).subscribe(list => { if (!this.model.department && list.length) this.model.department = list[0]; });
  }

  readonly isEdit = !!this.data.employee;
  /** Set when the form is opened from an accepted offer - saving completes the hire. */
  readonly candidateId = this.data.candidateId ?? null;
  readonly submitted = signal(false);

  readonly steps = [
    { label: 'Personal Details', icon: 'bi-person' },
    { label: 'Job Details', icon: 'bi-briefcase' },
    { label: 'KYC Document', icon: 'bi-file-earmark-lock2' },
    { label: 'Statutory & Bank', icon: 'bi-bank' },
    { label: 'Salary Structure', icon: 'bi-cash-stack' },
  ];
  readonly step = signal(0);
  password = '';
  confirmPassword = '';

  model: NewEmployeeInput = this.data.employee
    ? structuredClone((({ id, empCode, status, ...rest }) => rest)(this.data.employee))
    : this.hr.employeeDraftFor(this.candidateId ?? '') ?? {
      name: '', gender: 'Female', dob: null, phone: '', email: '', address: '', bloodGroup: '', photo: '', userType: 'Staff',
      designation: '', department: this.hr.departments[0] ?? '', branch: this.data.branch ?? '', reportingTo: '', joinDate: isoDate(),
      employmentType: 'Full Time', pan: '', aadhaarLast4: '', uan: '', bankName: '', accountNo: '', ifsc: '',
      emergencyContact: '', secondaryPhone: '', referralSource: '', referredBy: '', referralPhone: '', kycDocuments: [],
      salary: structureFromGross(20000),
    };

  readonly employeeTypes = EMPLOYEE_TYPES;
  /** Designation options are the login roles. */
  // ---- Designation picker (searchable dropdown) ----
  readonly desigOpen = signal(false);
  readonly desigQuery = signal('');
  readonly desigActive = signal(0);
  private readonly desigSearch = viewChild<ElementRef<HTMLInputElement>>('desigSearch');
  readonly filteredRoles = computed(() => {
    const q = this.desigQuery().trim().toLowerCase();
    const all = this.roles();
    return q ? all.filter(r => r.toLowerCase().includes(q)) : all;
  });
  toggleDesig(): void { if (this.desigOpen()) this.closeDesig(); else this.openDesig(); }
  openDesig(): void {
    this.desigQuery.set('');
    this.desigActive.set(Math.max(this.roles().indexOf(this.model.designation), 0));
    this.desigOpen.set(true);
    setTimeout(() => { this.desigSearch()?.nativeElement.focus(); this.scrollActive(); });
  }
  closeDesig(): void { this.desigOpen.set(false); }
  pickDesig(r: string): void { this.model.designation = r; this.closeDesig(); }
  private scrollActive(): void { document.querySelector('.desig-opt.active')?.scrollIntoView({ block: 'nearest' }); }
  onDesigKey(e: KeyboardEvent): void {
    if (!this.desigOpen()) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); this.openDesig(); }
      return;
    }
    const list = this.filteredRoles();
    if (e.key === 'ArrowDown') { e.preventDefault(); this.desigActive.set(Math.min(this.desigActive() + 1, list.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.desigActive.set(Math.max(this.desigActive() - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); const r = list[this.desigActive()]; if (r) this.pickDesig(r); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.closeDesig(); }
    else return;
    setTimeout(() => this.scrollActive());
  }
  readonly roles = signal<string[]>([]);
  /** True until the first role list is in (the dropdown says "Loading…" meanwhile). */
  readonly rolesLoading = signal(true);

  private applyRoles(roles: { name: string; slug?: string }[]): void {
    // Super Admin / Admin are system logins, not job designations: they are not offered for an employee.
    const names = roles.filter(r => !HIDDEN_DESIGNATION_SLUGS.includes(r.slug ?? '')).map(r => r.name);
    this.telecallerRoles.set(roles.filter(r => /telecaller/i.test(r.name)).map(r => r.name));
    // Keep a saved designation that is no longer a role selectable instead of blanking it.
    const current = this.model.designation;
    this.roles.set(current && !names.includes(current) ? [current, ...names] : names);
    this.rolesLoading.set(false);
  }
  /** Names of every role with "telecaller" in its name - choosing one as the designation asks for a telephony extension. */
  private readonly telecallerRoles = signal<string[]>([]);
  isTelecaller(): boolean {
    return this.telecallerRoles().includes(this.model.designation);
  }
  /** Same rule as the User form: letters, digits and * # _ - only. */
  extensionInvalid(): boolean {
    const ext = (this.model.extension ?? '').trim();
    return this.isTelecaller() && (!ext || !/^[A-Za-z0-9*#_-]+$/.test(ext) || ext.length > 30);
  }
  readonly photoError = signal<string | null>(null);
  readonly isSaving = signal(false);
  /** Branch or franchise first; the second dropdown then lists only units of that type. */
  readonly unitTypes: { value: 'branch' | 'franchise'; label: string; icon: string }[] = [
    { value: 'branch', label: 'Branch', icon: 'bi-diagram-3' },
    { value: 'franchise', label: 'Franchise', icon: 'bi-shop' },
  ];
  readonly unitType = signal<'branch' | 'franchise'>(
    this.model.branchType ?? (/\(Franchise\)$/.test(this.model.branch ?? '') ? 'franchise' : 'branch'),
  );
  /** Branches / franchises come from the API; the employee stores the unit by name and the API receives its id. */
  readonly branches = computed(() => {
    const type = this.unitType();
    const options = this.hr.branchOptions().filter(b => b.type === type);
    const names = options.map(b => b.name);
    const current = this.model.branch;
    // Keep a saved unit of this type that is no longer on offer (deactivated) selectable.
    const keepCurrent = current && !names.includes(current) && (this.model.branchType ?? 'branch') === type
      && !this.hr.branchOptions().some(b => b.name === current);
    return (keepCurrent ? [current, ...names] : names).map(name => ({
      name,
      label: options.find(o => o.name === name)?.shortName ?? name.replace(/ \(Franchise\)$/, ''),
    }));
  });

  /** Picked branches / franchises (ids of the chosen type); the first is the employee's main unit. */
  readonly unitIds = signal<number[]>(this.model.branchIds?.length ? [...this.model.branchIds] : this.model.branchId ? [this.model.branchId] : []);

  /** Options of the multi-select: every active unit of the chosen type (+ a saved one that is no longer active). */
  readonly unitOptions = computed<UnitMultiOption[]>(() => {
    const type = this.unitType();
    const options = this.hr.branchOptions().filter(b => b.type === type).map(b => ({ id: b.id, label: b.shortName || b.name }));
    const keep = this.model.branchId && (this.model.branchType ?? 'branch') === type && !options.some(o => o.id === this.model.branchId)
      ? [{ id: this.model.branchId, label: (this.model.branch ?? '').replace(/ \(Franchise\)$/, '') }] : [];
    return [...keep, ...options];
  });

  onUnitIds(ids: number[]): void {
    const keptName = this.model.branch;
    const keptId = this.model.branchId;
    this.unitIds.set(ids);
    this.model.branchIds = ids;
    this.model.branchId = ids[0] ?? null;
    // `branch` keeps the main unit's name (used by the rest of the form and the list).
    const main = this.hr.branchOptions().find(b => b.id === ids[0] && b.type === this.unitType());
    this.model.branch = main?.name ?? (ids[0] && ids[0] === keptId ? keptName : '');
  }

  setUnitType(type: 'branch' | 'franchise'): void {
    if (type === this.unitType()) return;
    this.unitType.set(type);
    this.model.branchType = type;
    // Units of the other type no longer fit: start again for the new type.
    this.onUnitIds([]);
  }
  private photoFile: File | null = null;
  private photoRemoved = false;
  private removedKycIds: string[] = [];

  ngOnInit(): void {
    this.model.userType ??= 'Staff';
    if (this.candidateId && !this.data.employee) this.loadCandidateDocuments(this.candidateId);
    this.model.deviceType ||= 'sip';
    // List rows mask the bank account and omit KYC files, so an edit starts from the full record.
    if (this.data.employee) {
      this.hr.fetchEmployee(this.data.employee.id).subscribe({
        next: full => {
          this.model.accountNo = full.accountNo;
          this.model.extension = full.extension;
          this.model.deviceType = full.deviceType || 'sip';
          this.model.sipUsername = full.sipUsername;
          this.model.sipDomain = full.sipDomain;
          this.model.kycDocuments = full.kycDocuments ?? [];
        },
        error: () => this.toast.error('Failed to load the full employee details. Please close and try again.'),
      });
    }
    this.hr.loadBranches().subscribe(list => {
      // The saved unit's type wins (a franchise employee opens on "Franchise").
      const saved = list.find(b => b.name === this.model.branch);
      if (saved) {
        this.unitType.set(saved.type);
        this.model.branchType = saved.type;
      }
      if (!this.model.branch || !saved) {
        if (!this.isEdit && list.length) {
          const pick = list.find(b => b.name === this.data.branch) ?? list.find(b => b.type === this.unitType()) ?? list[0];
          this.unitType.set(pick.type);
          this.model.branchType = pick.type;
          this.model.branch = pick.name;
        }
      }
      // An employee saved before several units existed (or a pre-picked branch) starts with its one unit ticked.
      if (!this.unitIds().length) {
        const first = list.find(b => b.name === this.model.branch && b.type === this.unitType());
        if (first) this.onUnitIds([first.id]);
      }
    });
    // Designations are the staff roles (Settings -> Roles, Type = Staff). Shown at once: the saved designation right
    // away, then the cached list from the last open, then the fresh list when the request answers.
    if (this.model.designation) this.roles.set([this.model.designation]);
    if (designationCache) this.applyRoles(designationCache);
    this.api.GetAllPages(`${ApiRoutesConstants.ROLES_GET_List}?type=staff`).pipe(catchError(() => of(null))).subscribe((roles: { name: string; slug?: string }[] | null) => {
      if (roles) {
        designationCache = roles;
        this.applyRoles(roles);
      }
      this.rolesLoading.set(false);
    });
  }

  initials(): string {
    return (this.model.name || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]?.toUpperCase()).join('');
  }

  onPhotoSelected(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) return void this.photoError.set('Choose an image file (JPG, PNG, WebP).');
    if (file.size > KYC_MAX_BYTES) return void this.photoError.set('Image must be 1 MB or smaller.');
    this.photoError.set(null);
    this.photoFile = file;
    this.photoRemoved = false;
    const reader = new FileReader();
    reader.onerror = () => this.photoError.set('Could not read the image.');
    reader.onload = () => (this.model.photo = String(reader.result));
    reader.readAsDataURL(file);
  }

  removePhoto(): void {
    this.model.photo = '';
    this.photoFile = null;
    this.photoRemoved = !!this.data.employee?.photo;
  }

  readonly referralSources = REFERRAL_SOURCES;
  readonly kycTypes = KYC_DOC_TYPES;
  readonly kycNo = kycNumberLabel;
  readonly kycAccept = KYC_ACCEPT;
  readonly kycError = signal<string | null>(null);
  kycType: KycDocType = 'Aadhaar';
  kycNumber = '';

  monthlyGross = salaryBreakup(this.model.salary).gross;

  breakup() {
    return salaryBreakup(this.model.salary);
  }

  /** Re-splits the structure from a new monthly gross; components stay editable afterwards. */
  applyGross(): void {
    this.model.salary = structureFromGross(Number(this.monthlyGross) || 0, this.model.salary);
  }

  // ---- Documents the candidate submitted during hiring verification, carried over as KYC documents ----
  readonly docsLoading = signal(false);
  readonly prefillNote = signal<string | null>(null);

  private static readonly VERIFICATION_TO_KYC: Record<string, KycDocType> = {
    'Photo ID (Aadhaar / Passport)': 'Aadhaar',
    'PAN Card': 'PAN',
    'Address Proof': 'Address Proof',
    'Education Certificates': 'Education Certificate',
    'Experience / Relieving Letter': 'Experience Letter',
    'Last 3 Payslips': 'Other',
    'Professional License / Registration': 'Other',
  };

  /** Converting a hired candidate: their uploaded (not rejected) verification documents are loaded into the KYC step. */
  private loadCandidateDocuments(candidateId: string): void {
    this.docsLoading.set(true);
    this.hr.fetchCandidate(candidateId).pipe(
      switchMap(candidate => {
        const docs = (candidate.verification?.documents ?? []).filter(d => d.id && d.status !== 'Rejected');
        if (!docs.length) return of([] as { doc: typeof docs[number]; file: File | null }[]);
        return forkJoin(docs.map(doc => this.hr.candidateDocumentFile(candidateId, doc).pipe(
          map(file => ({ doc, file: file as File | null })),
          catchError(() => of({ doc, file: null as File | null })),
        )));
      }),
      finalize(() => this.docsLoading.set(false)),
    ).subscribe({
      next: results => {
        const skipped: string[] = [];
        let added = 0;
        for (const { doc, file } of results) {
          if (!file || file.size > KYC_MAX_BYTES) { skipped.push(doc.type); continue; }
          if (this.kycDocs.some(k => k.fromVerification && k.fileName === file.name && k.type === (EmployeeForm.VERIFICATION_TO_KYC[doc.type] ?? 'Other'))) continue;
          this.kycDocs.push({
            id: uid('KYC'), type: EmployeeForm.VERIFICATION_TO_KYC[doc.type] ?? 'Other', number: '', fileName: file.name,
            mime: file.type, size: file.size, file, fromVerification: true, uploadedAt: doc.uploadedAt || new Date().toISOString(),
          });
          added++;
        }
        const parts: string[] = [];
        if (added) parts.push(`${added} document${added > 1 ? 's' : ''} loaded from the candidate's verification.`);
        if (skipped.length) parts.push(`Not carried over (missing or larger than 1 MB - upload again): ${skipped.join(', ')}.`);
        this.prefillNote.set(parts.join(' ') || null);
        this.syncStatutory();
      },
      error: () => this.prefillNote.set("The candidate's verification documents could not be loaded. Upload the KYC documents here."),
    });
  }

  /** Aadhaar / PAN number typed on a carried-over document (the file does not give us the number). */
  setKycNumber(doc: KycDocument, value: string): void {
    const raw = String(value ?? '');
    doc.number = doc.type === 'Aadhaar' ? raw.replace(/\D/g, '').slice(0, 12) : raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    this.syncStatutory();
  }

  kycNumberError(doc: KycDocument): string {
    if (!doc.number) return doc.type === 'Aadhaar' ? 'Enter the 12-digit Aadhaar number.' : 'Enter the PAN number.';
    if (doc.type === 'Aadhaar') return doc.number.replace(/\s/g, '').length === 12 ? '' : `Aadhaar needs 12 digits (${doc.number.length}/12).`;
    return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(doc.number) ? '' : 'PAN format: ABCDE1234F.';
  }

  get kycDocs(): KycDocument[] {
    return (this.model.kycDocuments ??= []);
  }

  /** Reads the chosen file into the employee record (PDF / JPG / PNG, up to 1 MB each). */
  addKyc(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    this.kycError.set(null);
    if (!file) return;
    if (!/\.(pdf|jpe?g|png)$/i.test(file.name)) return void this.kycError.set('Upload a PDF, JPG or PNG file.');
    if (file.size > KYC_MAX_BYTES) return void this.kycError.set('File is larger than 1 MB. Compress it and try again.');
    const number = this.kycNumberValue();
    if (number === null) {
      return void this.kycError.set(this.kycType === 'Aadhaar' ? 'Enter the full 12-digit Aadhaar number before choosing the file.' : 'Enter a valid PAN (ABCDE1234F) before choosing the file.');
    }
    const reader = new FileReader();
    reader.onerror = () => this.kycError.set('Could not read the file.');
    reader.onload = () => {
      this.kycDocs.push({
        id: uid('KYC'), type: this.kycType, number, fileName: file.name,
        mime: file.type, size: file.size, dataUrl: String(reader.result), file, uploadedAt: new Date().toISOString(),
      });
      this.kycNumber = '';
      this.syncStatutory();
    };
    reader.readAsDataURL(file);
  }

  /** Keeps the typed number in format: Aadhaar = 12 digits only, PAN = 10 upper-case letters / digits (ABCDE1234F). */
  onKycNumberChange(value: string): void {
    const raw = String(value ?? '');
    this.kycError.set(null);
    if (this.kycType === 'Aadhaar') this.kycNumber = raw.replace(/D/g, '').slice(0, 12);
    else if (this.kycType === 'PAN') this.kycNumber = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    else this.kycNumber = raw.slice(0, 30);
  }

  /** Inline format hint under the number box while it is typed (empty = fine). */
  get kycNumberHint(): string {
    const n = this.kycNumber;
    if (!n) return '';
    if (this.kycType === 'Aadhaar') return n.length === 12 ? '' : `Aadhaar needs 12 digits (${n.length}/12).`;
    if (this.kycType === 'PAN') return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(n) ? '' : 'PAN format: 5 letters, 4 digits, 1 letter (ABCDE1234F).';
    return '';
  }

  /** Aadhaar (full 12 digits) and PAN are typed here once; Statutory & Bank only mirrors them. */
  private kycNumberValue(): string | null {
    const raw = this.kycNumber.trim().toUpperCase();
    if (this.kycType === 'Aadhaar') {
      const digits = raw.replace(/\s|-/g, '');
      return /^[0-9]{12}$/.test(digits) ? digits.replace(/(\d{4})(?=\d)/g, '$1 ') : null;
    }
    if (this.kycType === 'PAN') return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(raw) ? raw : null;
    return raw;
  }

  /** Picking PAN offers the PAN already on the record (older employees) so it isn't retyped. */
  onKycTypeChange(type: KycDocType): void {
    this.kycType = type;
    this.kycError.set(null);
    this.kycNumber = type === 'PAN' ? this.model.pan : '';
  }

  /** Statutory & Bank Aadhaar (last 4) and PAN follow the latest KYC document of that type. */
  private syncStatutory(): void {
    const latest = (type: KycDocType) => [...this.kycDocs].reverse().find(d => d.type === type)?.number ?? '';
    const aadhaar = latest('Aadhaar').replace(/\s/g, '');
    this.model.aadhaarLast4 = aadhaar.slice(-4);
    this.model.pan = latest('PAN') || (this.kycDocs.some(d => d.type === 'PAN') ? '' : this.model.pan);
  }

  viewKyc(doc: KycDocument): void {
    this.hr.viewKycDocument(this.data.employee?.id ?? '', doc);
  }

  removeKyc(id: string): void {
    // Documents already saved on the server are deleted when the form is saved; picked-but-unsaved ones are just dropped.
    if (!this.kycDocs.find(d => d.id === id)?.file) this.removedKycIds.push(id);
    this.model.kycDocuments = this.kycDocs.filter(d => d.id !== id);
    this.syncStatutory();
  }

  sameAsPrimary(): boolean {
    return !!this.model.secondaryPhone && this.model.secondaryPhone === this.model.phone;
  }

  passwordMismatch(): boolean {
    return this.password !== this.confirmPassword;
  }

  /** Form controls (by `name`) that belong to each step, used to validate a step before moving on. */
  private readonly stepControls: string[][] = [
    ['name', 'phone', 'email', 'secondaryPhone', 'password', 'confirmPassword'],
    ['designation', 'branch', 'joinDate', 'referralPhone'],
    [],
    ['ifsc'],
    [],
  ];

  private stepValid(form: NgForm, index: number): boolean {
    const controlsOk = (index !== 1 || this.unitIds().length > 0) && this.stepControls[index].every(n => !form.controls[n] || form.controls[n].valid);
    return controlsOk
      && (index !== 0 || (!this.sameAsPrimary() && !this.passwordMismatch()))
      && (index !== 1 || !this.extensionInvalid());
  }

  goTo(index: number): void {
    this.step.set(index);
  }

  back(): void {
    this.step.update(s => Math.max(0, s - 1));
  }

  next(form: NgForm): void {
    this.submitted.set(true);
    if (!this.stepValid(form, this.step())) return;
    this.submitted.set(false);
    this.step.update(s => Math.min(this.steps.length - 1, s + 1));
  }

  save(form: NgForm): void {
    // Enter inside an earlier step advances instead of saving.
    if (this.step() < this.steps.length - 1) return this.next(form);
    this.submitted.set(true);
    const invalidStep = this.steps.findIndex((_, i) => !this.stepValid(form, i));
    if (invalidStep >= 0) return this.step.set(invalidStep);
    if (form.invalid || this.isSaving()) return;
    const payload = { ...this.model, pan: this.model.pan.toUpperCase(), ifsc: this.model.ifsc.toUpperCase() };
    this.isSaving.set(true);
    this.hr.saveEmployee(this.data.employee?.id ?? null, payload, {
      photo: this.photoFile, removePhoto: this.photoRemoved, removedKycIds: this.removedKycIds, candidateId: this.candidateId,
      password: this.password || undefined, passwordConfirmation: this.confirmPassword || undefined,
      telecaller: this.isTelecaller(),
    }).pipe(finalize(() => this.isSaving.set(false))).subscribe({
      next: () => {
        // Close the form first so only the success message shows (a hire also closes the candidate dialog behind it).
        this.dialogRef.close(true);
        this.toast.success(this.isEdit ? 'Employee updated successfully' : 'Employee added successfully');
      },
      error: (err: any) => {
        const firstError = err?.error?.errors ? (Object.values(err.error.errors)[0] as string[])?.[0] : null;
        this.toast.error(firstError || err?.error?.message || 'Failed to save employee. Please try again.');
      },
    });
  }

  close(): void {
    this.dialogRef.close();
  }
}
