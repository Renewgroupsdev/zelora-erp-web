import { splitCallNote } from '../../utils/call-note.util';
import { CommonModule } from '@angular/common';
import { Component, DestroyRef, ElementRef, HostListener, Inject, ViewChild, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subject, catchError, combineLatest, debounceTime, distinctUntilChanged, map, merge, of, startWith, switchMap } from 'rxjs';
import { BranchOptionsService } from '../../common-services/branch-options.service';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { FlowAppointment, FlowLead, FollowUpEntry } from '../../common-services/crm-flow.service';
import { FileUploadService, UploadDraft, uploadError } from '../../common-services/file-upload.service';
import { shrinkPhoto } from '../../models/branch-franchise.model';
import { CallerLogEntry } from '../../models/common-components.model';
import { TimePickerDirective } from '../../directives/time-picker.directive';
import { TimeSelect } from '../time-select/time-select';
import { ApiDataService } from '../../../core/http/api.service';
import { AuthService } from '../../../core/auth/auth.service';
import { ApiRoutesConstants } from '../../common-services/api-route-constants';
import { ToastService } from '../../common-services/toast.service';
import { to12Hour } from '../../utils/format.util';
import { EnquiryChatDay, groupByDay, parseEnquiryChat } from '../../utils/enquiry-chat.util';
import { LeadConversation } from '../lead-conversation/lead-conversation';
import { offerWhatsAppLink } from '../../utils/whatsapp-link.util';
import {
  BaldnessType,
  ComboOffer,
  PAYMENT_METHODS,
  PaymentStatus,
  TREATMENT_CATEGORIES,
  Treatment,
  TreatmentCategory,
  TreatmentPackage,
  baldnessTypesFor,
  formatCurrency,
  packagesByCategory,
} from '../../data/treatment-catalog';

export type LeadProfileStage = 'lead' | 'followup' | 'appointment';

/** One slot of the appointment grid (GET .../appointment-slots); `reason` says why a slot can't be picked. */
export interface AppointmentSlot {
  time: string;
  available: boolean;
  reason: string | null;
}

/** A doctor of the lead's branch / franchise who is free at the chosen appointment date and time. */
export interface AvailableDoctor {
  id: number;
  name: string;
}

/** Follow-up stage toggle: schedule the next visit, or just log a call/note against the lead. */
export type FollowUpMode = 'schedule' | 'notes';

/** Appointment stage treatment selection mode, mirroring the booking dialog. */
export type AppointmentBookingType = 'single' | 'combo' | 'package';

/** Which clinical photo gallery an upload/viewer action applies to. */
export type ClinicalPhotoTarget = 'before' | 'after';

interface ImageViewerState {
  target: ClinicalPhotoTarget;
  title: string;
  index: number;
}

export interface LeadProfileDialogData {
  lead: FlowLead;
  stage: LeadProfileStage;
  telecallers: string[];
  /** Read-only lead view (lead name clicked): details only - no quick call / WhatsApp, no assign form, no next-step buttons. */
  viewOnly?: boolean;
  /** Branch names to pick from; falls back to the built-in list when omitted. */
  branches?: string[];
  /** Telecaller name -> their branch name, used to pre-select the branch when a telecaller is chosen. */
  telecallerBranches?: Record<string, string>;
  /** Follow-up stage only - the lead's logged call history, shown via the "Call History" icon. */
  callLogEntries?: CallerLogEntry[];
  /** Appointment stage only - the richer booking record (service/date/payment) to display and complete. */
  appointment?: FlowAppointment;
  /** Appointment stage only - the treatment/combo catalog to pick from when filling in missing details. */
  treatments?: Treatment[];
  combos?: ComboOffer[];
  /** Appointment stage only - true when there's no booking yet (e.g. opened directly from Lead Management's
   *  "Appointment" action): shows editable branch/staff/date/time fields and a "Book Appointment" footer
   *  instead of the read-only summary + "Confirm as Client" used to complete an existing booking. */
  isNewBooking?: boolean;
}

export interface LeadProfileDialogResult {
  action: 'followup' | 'appointment' | 'confirm-client' | 'book-appointment' | 'close';
  lead: FlowLead;
  /** Set when action === 'appointment' - the date/time chosen in "Schedule Appointment" mode. */
  scheduledDate?: string;
  scheduledTime?: string;
  /** Set when action === 'confirm-client' or 'book-appointment' - the completed/new appointment. */
  appointment?: FlowAppointment;
  /** Set when action === 'confirm-client' or 'book-appointment' - the amount paid entered for this booking. */
  amountPaid?: number;
  /** Follow-up stage - true when the next step was already saved to the database by the dialog. */
  saved?: boolean;
}

@Component({
  selector: 'app-lead-profile-dialog',
  standalone: true,
  imports: [LeadConversation, CommonModule, ReactiveFormsModule, MatDialogModule, TimePickerDirective, TimeSelect],
  templateUrl: './lead-profile-dialog.html',
  styleUrl: './lead-profile-dialog.scss',
})
export class LeadProfileDialog {
  readonly form;
  readonly paymentMethods = PAYMENT_METHODS;
  private readonly branchOptions = inject(BranchOptionsService);
  /** Branch names from GET /branches/options plus the caller's list; the lead's own branch is always selectable. */
  readonly branches = computed(() => [...new Set([
    ...this.branchOptions.names(), ...(this.data.branches ?? []), ...(this.data.lead.branch ? [this.data.lead.branch] : []),
  ])]);
  readonly categories = TREATMENT_CATEGORIES;

  history: FollowUpEntry[];
  followupMode: FollowUpMode = 'schedule';
  showTreatmentError = false;

  // Appointment stage - treatment/combo/package selection (mirrors BookingFormDialog).
  selectedTreatmentKeys = new Set<string>();
  selectedComboKey: string | null = null;
  selectedPackageKey: string | null = null;
  bookingType: AppointmentBookingType = 'single';
  activeCategory: TreatmentCategory = TREATMENT_CATEGORIES[0];

  // Appointment stage - clinical examination photos (before/after), captured or uploaded to the server.
  beforeImages: string[] = [];
  afterImages: string[] = [];
  imageViewer: ImageViewerState | null = null;
  photoUploads = 0;
  photoError: string | null = null;
  private readonly uploads = inject(FileUploadService);
  /** Removed / unused clinical photos are deleted from the server once the appointment is saved (or the dialog is closed). */
  private readonly photoDraft: UploadDraft;

  constructor(
    private fb: FormBuilder,
    private dialog: MatDialog,
    private dialogRef: MatDialogRef<LeadProfileDialog, LeadProfileDialogResult>,
    private api: ApiDataService,
    private toast: ToastService,
    private auth: AuthService,
    @Inject(MAT_DIALOG_DATA) public data: LeadProfileDialogData,
  ) {
    this.branchOptions.ensure();
    const lead = data.lead;
    const appointment = data.appointment;
    this.history = [...(lead.history ?? [])];

    const today = new Date();
    const isoToday = this.today;
    const nowTime = today.toTimeString().slice(0, 5);

    this.form = this.fb.group({
      telecaller: [lead.telecaller || '', Validators.required],
      branch: [lead.branch || '', Validators.required],
      notes: [lead.notes || '', Validators.required],
      // followUpDate on seed/imported rows is a display string (e.g. "12-Sep-2026, 03:00 PM"), not an
      // ISO date the <input type="date"> could parse - always start this picker blank instead.
      scheduleDate: [''],
      scheduleTime: [''],
      scheduleDoctor: [''],
      entryDate: [isoToday],
      entryTime: [nowTime],
      nextFollowUpDate: [''],
      nextFollowUpTime: [''],
      doctorNotes: [appointment?.doctorNotes ?? ''],
      paymentMethod: [appointment?.paymentMethod || PAYMENT_METHODS[0]],
      amountPaid: [appointment?.paymentStatus === 'Paid' ? (appointment?.total ?? 0) : 0, [Validators.min(0)]],
      discountPercent: [0, [Validators.min(0), Validators.max(50)]],
      baldnessType: [appointment?.baldnessType ?? ''],
      // New-booking-only fields (Lead Management's "Appointment" action skips straight to booking).
      apptBranch: [appointment?.branch || lead.branch || ''],
      apptStaff: [appointment?.staff || lead.telecaller || ''],
      apptDate: [appointment?.date || ''],
      apptTime: [appointment?.startTime || ''],
    });

    // Follow-up stage: the lead keeps the telecaller and branch it was assigned to, so they are shown but not editable.
    if (data.stage === 'followup') {
      this.form.get('telecaller')?.disable();
      this.form.get('branch')?.disable();
      this.watchDoctorAvailability();
      this.watchSlots();
    }

    this.beforeImages = [...(appointment?.beforeImages ?? [])];
    this.afterImages = [...(appointment?.afterImages ?? [])];

    this.photoDraft = this.uploads.draft('appointment_clinical', [...this.beforeImages, ...this.afterImages]);
    this.dialogRef.afterClosed().subscribe(result => {
      const saved = result?.action === 'confirm-client' || result?.action === 'book-appointment';
      if (saved) this.photoDraft.commit([...this.beforeImages, ...this.afterImages]);
      else this.photoDraft.discard();
    });

    (appointment?.treatmentKeys ?? []).forEach(key => this.selectedTreatmentKeys.add(key));
    this.selectedComboKey = appointment?.comboKey ?? null;
    this.selectedPackageKey = appointment?.packageKey ?? null;

    if (this.selectedComboKey) {
      this.bookingType = 'combo';
    } else if (this.selectedPackageKey) {
      this.bookingType = 'package';
    } else {
      const firstKey = [...this.selectedTreatmentKeys][0];
      const firstTreatment = firstKey ? (data.treatments ?? []).find(t => t.key === firstKey) : undefined;
      this.activeCategory = firstTreatment?.category ?? TREATMENT_CATEGORIES[0];
    }
  }

  // ---------------------------------------------------------------------
  // Schedule Appointment - doctors free at the picked date and time
  // ---------------------------------------------------------------------

  private readonly destroyRef = inject(DestroyRef);
  private readonly doctorLookup = new Subject<void>();

  /** Doctors of the lead's branch / franchise who are free at the picked date + time (GET .../available-doctors). */
  doctors: AvailableDoctor[] = [];
  /** How many doctors the branch / franchise has at all (null until a lookup finishes) - "none free" vs "none set up". */
  doctorsTotal: number | null = null;
  doctorsLoading = false;
  doctorsError = '';
  showDoctorError = false;

  /**
   * Reloads the doctor list whenever the appointment date or time changes (a later pick cancels the lookup still
   * running). Until both are chosen the dropdown stays disabled.
   */
  private watchDoctorAvailability(): void {
    const date = this.form.get('scheduleDate')!;
    const time = this.form.get('scheduleTime')!;
    const doctor = this.form.get('scheduleDoctor')!;
    doctor.disable({ emitEvent: false });

    const slotChanged$ = combineLatest([date.valueChanges.pipe(startWith(date.value)), time.valueChanges.pipe(startWith(time.value))]).pipe(
      map(([d, t]) => `${d ?? ''}|${t ?? ''}`),
      distinctUntilChanged(),
      debounceTime(250),
    );

    merge(slotChanged$, this.doctorLookup).pipe(
      switchMap(() => {
        const d = String(date.value ?? '');
        const t = String(time.value ?? '');
        this.showDoctorError = false;
        if (!d || !t || this.isPast(d)) {
          this.setDoctors([], null, '');
          return EMPTY;
        }
        this.doctorsLoading = true;
        this.doctorsError = '';
        const url = `${ApiRoutesConstants.LEAD_VALIDATE}/${this.data.lead.id}/available-doctors?date=${d}&time=${encodeURIComponent(t)}`;
        return (this.api.GET(url) as Observable<any>).pipe(
          map(res => ({ res, error: '' })),
          catchError(err => of({ res: null, error: err?.error?.message || 'Could not load the available doctors.' })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(({ res, error }) => this.setDoctors((res?.data ?? []) as AvailableDoctor[], error ? null : Number(res?.meta?.doctors ?? 0), error));
  }

  private setDoctors(doctors: AvailableDoctor[], total: number | null, error: string): void {
    const control = this.form.get('scheduleDoctor')!;
    this.doctors = doctors;
    this.doctorsTotal = total;
    this.doctorsError = error;
    this.doctorsLoading = false;

    // A doctor picked earlier who is no longer free at the new slot is cleared.
    if (!doctors.some(d => String(d.id) === String(control.value))) control.setValue('', { emitEvent: false });
    if (doctors.length) control.enable({ emitEvent: false });
    else control.disable({ emitEvent: false });
  }

  retryDoctors(): void {
    this.doctorLookup.next();
  }

  // ---------------------------------------------------------------------
  // Schedule Appointment - 45-minute slot grid (booked slots are disabled)
  // ---------------------------------------------------------------------

  slots: AppointmentSlot[] = [];
  slotsLoading = false;
  slotsError = '';
  slotMinutes = 45;

  /** Loads the slot grid whenever the appointment date changes; a picked time that is no longer free is cleared. */
  private watchSlots(): void {
    const date = this.form.get('scheduleDate')!;
    const time = this.form.get('scheduleTime')!;

    date.valueChanges.pipe(
      startWith(date.value),
      map(d => String(d ?? '')),
      distinctUntilChanged(),
      switchMap(d => {
        this.slots = [];
        this.slotsError = '';
        if (!d || this.isPast(d)) { this.slotsLoading = false; return EMPTY; }
        this.slotsLoading = true;
        return (this.api.GET(`${ApiRoutesConstants.LEAD_VALIDATE}/${this.data.lead.id}/appointment-slots?date=${d}`) as Observable<any>).pipe(
          map(res => ({ res, error: '' })),
          catchError(err => of({ res: null, error: err?.error?.message || 'Could not load the appointment slots.' })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(({ res, error }) => {
      this.slots = (res?.data ?? []) as AppointmentSlot[];
      this.slotMinutes = Number(res?.meta?.slot_minutes ?? this.slotMinutes);
      this.slotsError = error;
      this.slotsLoading = false;
      const picked = String(time.value ?? '');
      if (picked && !this.slots.some(s => s.time === picked && s.available)) time.setValue('');
    });
  }

  selectSlot(slot: AppointmentSlot): void {
    if (!slot.available) return;
    const time = this.form.get('scheduleTime')!;
    time.setValue(time.value === slot.time ? '' : slot.time);
    time.markAsTouched();
  }

  get bookedSlotCount(): number {
    return this.slots.filter(s => !s.available && s.reason !== 'Time has passed').length;
  }

  get slotHint(): string {
    if (this.slotsError) return this.slotsError;
    if (!this.slots.length) return '';
    if (!this.slots.some(s => s.available)) return 'Every slot on this date is taken. Pick another date.';
    return `Each visit takes ${this.slotMinutes} minutes. Greyed slots are already booked or have no doctor free.`;
  }

  /** Slots grouped Morning / Afternoon / Evening, each with how many are still free. */
  get slotGroups(): { key: string; label: string; icon: string; slots: AppointmentSlot[]; free: number }[] {
    const defs = [
      { key: 'morning', label: 'Morning', icon: 'bi-sunrise', from: 0, to: 12 },
      { key: 'afternoon', label: 'Afternoon', icon: 'bi-sun', from: 12, to: 16 },
      { key: 'evening', label: 'Evening', icon: 'bi-moon-stars', from: 16, to: 24 },
    ];
    return defs
      .map(d => {
        const slots = this.slots.filter(s => { const h = Number(s.time.slice(0, 2)); return h >= d.from && h < d.to; });
        return { key: d.key, label: d.label, icon: d.icon, slots, free: slots.filter(s => s.available).length };
      })
      .filter(g => g.slots.length);
  }

  /** "11:15 AM - 12:00 PM" for the picked slot, or '' when none is picked. */
  get selectedSlotRange(): string {
    const picked = String(this.form.get('scheduleTime')?.value ?? '');
    if (!picked) return '';
    const [h, m] = picked.split(':').map(Number);
    const end = new Date(2000, 0, 1, h, m + this.slotMinutes);
    const endText = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
    return `${this.slotLabel(picked)} - ${this.slotLabel(endText)}`;
  }

  slotLabel(time: string): string {
    return to12Hour(time) ?? time;
  }

  get hasSlot(): boolean {
    return !!this.form.get('scheduleDate')?.value && !!this.form.get('scheduleTime')?.value;
  }

  get doctorPlaceholder(): string {
    if (!this.hasSlot) return 'Pick date and time first';
    if (this.doctorsLoading) return 'Checking availability…';
    if (this.doctorsError) return 'Could not load doctors';
    if (this.doctorsTotal === 0) return 'No doctor set up for this branch';
    if (!this.doctors.length) return 'No doctor available at this time';
    return 'Select available doctor';
  }

  get doctorHint(): string {
    if (!this.hasSlot || this.doctorsLoading) return '';
    if (this.doctorsError) return this.doctorsError;
    if (this.doctorsTotal === 0) return 'This branch / franchise has no doctor yet, so the visit is booked without one.';
    if (!this.doctors.length) return 'Every doctor here is booked or on leave at this time. Try another time.';
    return `${this.doctors.length} of ${this.doctorsTotal} doctor${this.doctorsTotal === 1 ? '' : 's'} available at ${this.formatTime(String(this.form.get('scheduleTime')?.value ?? ''))}.`;
  }

  /** Why the appointment can't be saved yet because of the doctor, or null when it can. */
  private doctorProblem(): string | null {
    if (this.doctorsLoading) return 'Checking doctor availability. Please wait a moment.';
    if (this.doctorsError) return this.doctorsError;
    if (this.doctorsTotal === 0) return null; // a branch without doctors books without one
    if (!this.doctors.length) return 'No doctor is available at this time. Pick another time.';
    if (!this.form.getRawValue().scheduleDoctor) return 'Select an available doctor.';
    return null;
  }

  get isLead(): boolean { return this.data.stage === 'lead'; }
  get isFollowUp(): boolean { return this.data.stage === 'followup'; }
  get isAppointment(): boolean { return this.data.stage === 'appointment'; }
  get isNewBooking(): boolean { return this.isAppointment && !!this.data.isNewBooking; }

  get stageLabel(): string {
    if (this.isLead) return 'New Lead';
    if (this.isFollowUp) return 'Follow-Up';
    if (this.isNewBooking) return 'Book Appointment';
    return 'Appointment';
  }

  initials(name: string): string {
    return name.split(/\s+/).map(value => value[0]).slice(0, 2).join('').toUpperCase();
  }

  /** Lead number as the list shows it (LD-00053); a non-numeric id is shown as it is. */
  get leadCode(): string {
    const id = String(this.data.lead.id ?? '').trim();
    if (!id) return '';
    return /^\d+$/.test(id) ? `LD-${id.padStart(5, '0')}` : id;
  }

  get viewOnly(): boolean { return !!this.data.viewOnly; }

  private chatReason: string | undefined;
  private chatCache: EnquiryChatDay[] = [];

  /** Read-only enquiry conversation built from the lead's stored enquiry history (parsed once per reason text). */
  get enquiryChat(): EnquiryChatDay[] {
    const reason = this.data.lead.reason;
    if (reason !== this.chatReason) {
      this.chatReason = reason;
      this.chatCache = groupByDay(parseEnquiryChat(reason, this.data.lead.source));
    }
    return this.chatCache;
  }

  /** Opens at the latest message. */
  @ViewChild('chatScroll') set chatScroll(ref: ElementRef<HTMLElement> | undefined) {
    const el = ref?.nativeElement;
    if (el) { setTimeout(() => { el.scrollTop = el.scrollHeight; }); }
  }

  isInvalid(controlName: string): boolean {
    const control = this.form.get(controlName);
    return !!(control && control.invalid && (control.dirty || control.touched));
  }

  formatDateDisplay(iso: string): string {
    if (!iso) return '';
    const date = new Date(`${iso}T00:00:00`);
    if (Number.isNaN(date.getTime())) return iso;

    const day = String(date.getDate()).padStart(2, '0');
    const month = date.toLocaleString('en-US', { month: 'short' });
    return `${day}-${month}-${date.getFullYear()}`;
  }

  formatTime(time: string): string {
    if (!time) return '';
    const [hh, mm] = time.split(':').map(Number);
    if (Number.isNaN(hh) || Number.isNaN(mm)) return time;
    const period = hh >= 12 ? 'PM' : 'AM';
    const displayHour = hh % 12 === 0 ? 12 : hh % 12;
    return `${displayHour}:${String(mm).padStart(2, '0')} ${period}`;
  }

  /** Flags obviously fake numbers (too short, all-same-digit, or a straight sequence) so a
   *  telecaller is nudged to verify before acting on this lead. */
  get phoneWarning(): string | null {
    if (!this.isLead) return null;
    const digits = this.data.lead.phone.replace(/\D/g, '');
    const local = digits.length > 10 ? digits.slice(-10) : digits;
    const isSuspicious = local.length < 10 || /^(\d)\1{9}$/.test(local) || '0123456789'.includes(local) || '9876543210'.includes(local);
    return isSuspicious ? 'This contact number looks suspicious (too short, repeated, or sequential digits). Double-check before proceeding.' : null;
  }

  setFollowupMode(mode: FollowUpMode): void {
    this.followupMode = mode;
  }

  /** Calls and follow-up notes already recorded for the lead, shown as one timeline above the follow-up form. */
  /** History shows the latest two records; "Show more" expands the rest (the dialog scrolls, the list never gets a scrollbar). */
  readonly recordsPreview = 2;
  showAllRecords = false;

  get visibleRecords() {
    return this.showAllRecords ? this.records : this.records.slice(0, this.recordsPreview);
  }

  get records(): { kind: 'call' | 'followup'; who: string; when: string; notes: string; next: string; head: string; reminder: string }[] {
    const calls = (this.data.callLogEntries ?? []).map(c => ({ kind: 'call' as const, who: c.telecallerName || 'Unknown', when: c.dateTime, notes: c.notes, next: '', ...splitCallNote(c.notes) }));
    const notes = this.history.map(h => ({
      kind: 'followup' as const, who: h.telecaller || 'Unknown', when: h.date, notes: h.notes, ...splitCallNote(h.notes),
      next: h.nextFollowUpDate ? `${this.formatDateDisplay(h.nextFollowUpDate)}${h.nextFollowUpTime ? ', ' + this.formatTime(h.nextFollowUpTime) : ''}` : '',
    }));
    return [...calls, ...notes];
  }

  private composeEntryDate(): string {
    const entryDate = this.form.get('entryDate')?.value;
    const entryTime = this.form.get('entryTime')?.value;
    if (!entryDate) return new Date().toLocaleString();
    const display = this.formatDateDisplay(entryDate);
    return entryTime ? `${display}, ${this.formatTime(entryTime)}` : display;
  }

  private buildEntryFromForm(telecaller: string, notes: string): FollowUpEntry {
    const nextFollowUpDate = this.form.get('nextFollowUpDate')?.value || undefined;
    const nextFollowUpTime = this.form.get('nextFollowUpTime')?.value || undefined;
    return { date: this.composeEntryDate(), telecaller, notes, nextFollowUpDate, nextFollowUpTime };
  }

  saving = false;

  /** Follow-up notes added with "+ Add follow-up note". They only live here until "Save Follow-up" sends them all in one request. */
  pendingEntries: { notes: string; date: string; time: string }[] = [];

  /** Today as local "yyyy-MM-dd" - the earliest follow-up / appointment day (the API rejects earlier ones).
   *  Built from local time, not toISOString(), which is UTC and gives yesterday before 05:30 IST. */
  get today(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private isPast(date: string | null | undefined): boolean {
    return !!date && date < this.today;
  }

  /** "Add follow-up note": puts the note + next call-back on the list below (no API call yet). */
  addFollowUpEntry(): void {
    const value = this.form.getRawValue();
    const notes = String(value.notes ?? '').trim();
    const date = value.nextFollowUpDate;

    if (!notes || !date) {
      this.form.markAllAsTouched();
      this.toast.error('Add a follow-up note and the next follow-up date.');
      return;
    }
    if (this.isPast(date)) {
      this.toast.error('The next follow-up date must be today or later.');
      return;
    }

    this.pendingEntries = [...this.pendingEntries, { notes, date, time: value.nextFollowUpTime ?? '' }];
    this.form.get('notes')?.reset('');
    this.form.get('nextFollowUpDate')?.reset('');
    this.form.get('nextFollowUpTime')?.reset('');
  }

  removePendingEntry(index: number): void {
    this.pendingEntries = this.pendingEntries.filter((_, i) => i !== index);
  }

  /** Who is saving, by login type: employee -> `employee_id` (hr_employees id), customer -> `customer_id`, otherwise `user_id` (users id). */
  private get actor(): { user_id: number } | { employee_id: number } | { customer_id: number } {
    const user = this.auth.currentUser();
    const employeeId = user?.['employee_id'] as number | undefined;
    if (user?.login_type === 'employee' && employeeId) return { employee_id: employeeId };
    if (user?.login_type === 'customer') return { customer_id: user.id };
    return { user_id: user?.id as number };
  }

  /**
   * Follow-up stage: ONE call to POST telephony/leads/{id}/next-step stores the telecaller's next step in the
   * database - every added follow-up note (follow_ups + call history, lead.next_follow_up_at = the soonest) or an
   * appointment slot (schedules) - together with the saving user's id / employee id.
   */
  private saveNextStep(kind: 'follow_up' | 'appointment'): void {
    const value = this.form.getRawValue();
    const isAppointment = kind === 'appointment';
    let body: Record<string, unknown>;

    if (isAppointment) {
      if (!value.scheduleDate || !value.scheduleTime) {
        this.form.markAllAsTouched();
        this.toast.error('Pick the appointment date and time.');
        return;
      }
      if (this.isPast(value.scheduleDate)) {
        this.toast.error('The appointment date must be today or later.');
        return;
      }
      const doctorProblem = this.doctorProblem();
      if (doctorProblem) {
        this.showDoctorError = true;
        this.toast.error(doctorProblem);
        return;
      }
      body = {
        kind, date: value.scheduleDate, time: to12Hour(value.scheduleTime), notes: String(value.notes ?? '').trim() || null,
        ...(value.scheduleDoctor ? { doctor_id: Number(value.scheduleDoctor) } : {}),
      };
    } else {
      // A note typed in the form but not added yet is saved too.
      const entries = [...this.pendingEntries];
      const notes = String(value.notes ?? '').trim();
      if (notes && value.nextFollowUpDate) entries.push({ notes, date: value.nextFollowUpDate, time: value.nextFollowUpTime ?? '' });

      if (!entries.length) {
        this.form.markAllAsTouched();
        this.toast.error('Add a follow-up note and the next follow-up date.');
        return;
      }
      // Notes added earlier can have gone stale (e.g. the dialog was left open past midnight).
      const past = entries.find(e => this.isPast(e.date));
      if (past) {
        this.toast.error(`Follow-up date ${this.formatDateDisplay(past.date)} is in the past. Pick today or a later date.`);
        return;
      }
      body = { kind, entries: entries.map(e => ({ notes: e.notes, date: e.date, time: to12Hour(e.time) })) };
    }

    this.saving = true;
    this.api.POST(`${ApiRoutesConstants.LEAD_VALIDATE}/${this.data.lead.id}/next-step`, { ...body, ...this.actor }).subscribe({
      next: (res: any) => {
        this.saving = false;
        this.toast.success(res?.message || (isAppointment ? 'Appointment booked.' : 'Next follow-up saved.'));
        if (isAppointment) offerWhatsAppLink(res?.whatsapp_link);
        // booked, but the WhatsApp confirmation did not go out: say why instead of hiding it in the server log
        if (isAppointment && res?.whatsapp_error) this.toast.error('WhatsApp confirmation not sent: ' + res.whatsapp_error);
        this.dialogRef.close({ action: isAppointment ? 'appointment' : 'followup', lead: this.data.lead, saved: true });
      },
      error: (err: any) => {
        this.saving = false;
        this.toast.error(err?.error?.message || 'Unable to save. Please try again.');
      },
    });
  }

  // ---------------------------------------------------------------------
  // Appointment stage - complete missing details & confirm as client
  // ---------------------------------------------------------------------

  get availableTreatments(): Treatment[] {
    return this.data.treatments ?? [];
  }

  get availableCombos(): ComboOffer[] {
    return this.data.combos ?? [];
  }

  get availablePackages(): TreatmentPackage[] {
    return packagesByCategory(this.activeCategory);
  }

  treatmentName(key: string): string {
    return this.availableTreatments.find(t => t.key === key)?.name ?? key;
  }

  isTreatmentSelected(key: string): boolean {
    return this.selectedTreatmentKeys.has(key);
  }

  toggleTreatment(key: string): void {
    if (this.selectedComboKey) return;
    if (this.selectedTreatmentKeys.has(key)) this.selectedTreatmentKeys.delete(key);
    else this.selectedTreatmentKeys.add(key);
  }

  selectCombo(comboKey: string): void {
    if (this.selectedComboKey === comboKey) {
      this.selectedComboKey = null;
      this.selectedTreatmentKeys.clear();
    } else {
      const combo = this.availableCombos.find(c => c.key === comboKey);
      this.selectedComboKey = comboKey;
      this.selectedTreatmentKeys = new Set(combo?.treatmentKeys ?? []);
    }
  }

  isPackageSelected(key: string): boolean {
    return this.selectedPackageKey === key;
  }

  selectPackage(packageKey: string): void {
    this.selectedPackageKey = this.selectedPackageKey === packageKey ? null : packageKey;
  }

  setBookingType(type: AppointmentBookingType): void {
    if (this.bookingType === type) return;
    this.bookingType = type;
    this.selectedTreatmentKeys.clear();
    this.selectedComboKey = null;
    this.selectedPackageKey = null;
  }

  setCategory(category: TreatmentCategory): void {
    this.activeCategory = category;
    this.selectedPackageKey = null;
  }

  get showBaldnessTypes(): boolean {
    return this.bookingType === 'single' && this.activeCategory === 'Hair' && this.baldnessTypeOptions.length > 0;
  }

  get baldnessTypeOptions(): BaldnessType[] {
    return baldnessTypesFor(this.data.lead.gender);
  }

  treatmentsInCategory(category: TreatmentCategory): Treatment[] {
    const gender = this.data.lead.gender;
    return this.availableTreatments.filter(t => t.category === category && (!t.gender || t.gender === 'All' || !gender || t.gender === gender));
  }

  private rawSumFor(keys: string[]): number {
    return keys.reduce((sum, key) => sum + (this.availableTreatments.find(t => t.key === key)?.price ?? 0), 0);
  }

  get priceAfterCombo(): number {
    if (this.selectedComboKey) return this.availableCombos.find(c => c.key === this.selectedComboKey)?.price ?? 0;
    if (this.selectedPackageKey) return this.availablePackages.find(p => p.key === this.selectedPackageKey)?.price ?? 0;
    return this.rawSumFor([...this.selectedTreatmentKeys]);
  }

  get comboSavings(): number {
    if (!this.selectedComboKey) return 0;
    const combo = this.availableCombos.find(c => c.key === this.selectedComboKey);
    if (!combo) return 0;
    return Math.max(0, this.rawSumFor(combo.treatmentKeys) - combo.price);
  }

  get extraDiscountAmount(): number {
    const pct = Number(this.form.get('discountPercent')?.value) || 0;
    return Math.round((this.priceAfterCombo * pct) / 100);
  }

  get appointmentTotal(): number {
    return Math.max(0, this.priceAfterCombo - this.extraDiscountAmount);
  }

  get hasTreatmentSelection(): boolean {
    return this.selectedTreatmentKeys.size > 0 || !!this.selectedComboKey || !!this.selectedPackageKey;
  }

  get serviceLabel(): string {
    if (this.selectedComboKey) return this.availableCombos.find(c => c.key === this.selectedComboKey)?.name ?? '';
    if (this.selectedPackageKey) return this.availablePackages.find(p => p.key === this.selectedPackageKey)?.name ?? '';
    const label = [...this.selectedTreatmentKeys].map(key => this.treatmentName(key)).join(' + ');
    return label || (this.data.appointment?.service ?? '');
  }

  get paymentStatus(): PaymentStatus {
    const paid = Number(this.form.get('amountPaid')?.value) || 0;
    const total = this.appointmentTotal;
    if (total <= 0) return this.data.appointment?.paymentStatus ?? 'Pending';
    if (paid >= total) return 'Paid';
    if (paid > 0) return 'Partial';
    return 'Pending';
  }

  get paymentStatusClass(): string {
    const map: Record<PaymentStatus, string> = { Paid: 'status-green', Partial: 'status-orange', Pending: 'status-gray' };
    return map[this.paymentStatus];
  }

  paymentIcon(method: string): string {
    const map: Record<string, string> = { Cash: 'bi-cash-stack', Card: 'bi-credit-card-2-front', UPI: 'bi-phone', 'Net Banking': 'bi-bank' };
    return map[method] ?? 'bi-cash-stack';
  }

  formatCurrency(value: number): string {
    return formatCurrency(value);
  }

  markPaidInFull(): void {
    const control = this.form.get('amountPaid');
    control?.setValue(this.appointmentTotal);
    control?.markAsDirty();
  }

  // ---------------------------------------------------------------------
  // Clinical examination photos (before/after)
  // ---------------------------------------------------------------------

  private imagesFor(target: ClinicalPhotoTarget): string[] {
    return target === 'before' ? this.beforeImages : this.afterImages;
  }

  /** Uploads every selected file (camera capture or file picker - both land on the same `<input type="file">`)
   *  to the server (uploads/appointment_clinical) and keeps the returned URL on the appointment. */
  onPhotoSelected(event: Event, target: ClinicalPhotoTarget): void {
    const input = event.target as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    input.value = '';
    this.photoError = null;

    files.forEach(async file => {
      this.photoUploads++;
      try {
        const photo = await shrinkPhoto(file, 1600);
        this.uploads.upload('appointment_clinical', photo).subscribe({
          next: up => {
            this.photoDraft.track(up.url);
            if (target === 'before') this.beforeImages = [...this.beforeImages, up.url];
            else this.afterImages = [...this.afterImages, up.url];
            this.photoUploads--;
          },
          error: err => {
            this.photoError = uploadError(err, 'Could not upload the photo. Please try again.');
            this.photoUploads--;
          },
        });
      } catch (e) {
        this.photoError = (e as Error).message;
        this.photoUploads--;
      }
    });
  }

  removePhoto(target: ClinicalPhotoTarget, index: number): void {
    const images = this.imagesFor(target).filter((_, i) => i !== index);
    if (target === 'before') this.beforeImages = images;
    else this.afterImages = images;

    if (this.imageViewer?.target === target) {
      if (!images.length) this.imageViewer = null;
      else this.imageViewer = { ...this.imageViewer, index: Math.min(this.imageViewer.index, images.length - 1) };
    }
  }

  openImageViewer(target: ClinicalPhotoTarget, index: number): void {
    this.imageViewer = { target, index, title: target === 'before' ? 'Before Photos' : 'After Photos' };
  }

  closeImageViewer(): void {
    this.imageViewer = null;
  }

  get viewerImages(): string[] {
    return this.imageViewer ? this.imagesFor(this.imageViewer.target) : [];
  }

  get viewerImage(): string {
    return this.imageViewer ? this.viewerImages[this.imageViewer.index] ?? '' : '';
  }

  viewerPrev(): void {
    if (!this.imageViewer) return;
    const total = this.viewerImages.length;
    this.imageViewer = { ...this.imageViewer, index: (this.imageViewer.index - 1 + total) % total };
  }

  viewerNext(): void {
    if (!this.imageViewer) return;
    const total = this.viewerImages.length;
    this.imageViewer = { ...this.imageViewer, index: (this.imageViewer.index + 1) % total };
  }

  @HostListener('document:keydown', ['$event'])
  onViewerKeydown(event: KeyboardEvent): void {
    if (!this.imageViewer) return;
    if (event.key === 'Escape') this.closeImageViewer();
    else if (event.key === 'ArrowLeft') this.viewerPrev();
    else if (event.key === 'ArrowRight') this.viewerNext();
  }

  confirmAsClient(): void {
    if (!this.data.appointment) return;

    const value = this.form.getRawValue();
    const appointment: FlowAppointment = {
      ...this.data.appointment,
      service: this.serviceLabel,
      treatmentKeys: [...this.selectedTreatmentKeys],
      comboKey: this.selectedComboKey,
      packageKey: this.selectedPackageKey ?? undefined,
      baldnessType: this.showBaldnessTypes ? (value.baldnessType || undefined) : undefined,
      subtotal: this.priceAfterCombo,
      discountAmount: this.extraDiscountAmount,
      total: this.appointmentTotal,
      doctorNotes: value.doctorNotes ?? '',
      paymentMethod: value.paymentMethod ?? this.data.appointment.paymentMethod,
      paymentStatus: this.paymentStatus,
      beforeImages: this.beforeImages,
      afterImages: this.afterImages,
    };

    this.dialogRef.close({ action: 'confirm-client', lead: this.data.lead, appointment, amountPaid: Number(value.amountPaid) || 0 });
  }

  bookNewAppointment(): void {
    const value = this.form.getRawValue();

    if (!value.apptBranch || !value.apptStaff || !value.apptDate || !value.apptTime) {
      this.form.markAllAsTouched();
      return;
    }

    if (!this.hasTreatmentSelection) {
      this.showTreatmentError = true;
      return;
    }
    this.showTreatmentError = false;

    const appointment: FlowAppointment = {
      ...this.data.lead,
      branch: value.apptBranch,
      telecaller: value.apptStaff,
      service: this.serviceLabel,
      date: value.apptDate,
      startTime: value.apptTime,
      staff: value.apptStaff,
      treatmentKeys: [...this.selectedTreatmentKeys],
      comboKey: this.selectedComboKey,
      packageKey: this.selectedPackageKey ?? undefined,
      baldnessType: this.showBaldnessTypes ? (value.baldnessType || undefined) : undefined,
      subtotal: this.priceAfterCombo,
      discountAmount: this.extraDiscountAmount,
      total: this.appointmentTotal,
      doctorNotes: value.doctorNotes ?? '',
      paymentMethod: value.paymentMethod ?? PAYMENT_METHODS[0],
      paymentStatus: this.paymentStatus,
      status: 'Appointment',
      beforeImages: this.beforeImages,
      afterImages: this.afterImages,
    };

    this.dialogRef.close({ action: 'book-appointment', lead: this.data.lead, appointment, amountPaid: Number(value.amountPaid) || 0 });
  }

  // ---------------------------------------------------------------------

  onTelecallerChange(): void {
    const branch = this.data.telecallerBranches?.[this.form.get('telecaller')?.value ?? ''];
    if (branch && this.branches().includes(branch)) this.form.patchValue({ branch });
  }

  close(): void { this.dialogRef.close({ action: 'close', lead: this.data.lead }); }

  save(action: 'followup' | 'appointment'): void {
    if (this.isFollowUp) {
      this.saveNextStep(action === 'appointment' ? 'appointment' : 'follow_up');
      return;
    }

    const value = this.form.getRawValue();

    if (!value.telecaller || !value.branch) {
      this.form.markAllAsTouched();
      return;
    }

    if (action === 'appointment') {
      if (!value.scheduleDate || !value.scheduleTime) {
        this.form.markAllAsTouched();
        return;
      }
    } else if (this.isLead && !value.notes) {
      this.form.markAllAsTouched();
      return;
    } else if (this.isFollowUp && !value.notes && this.history.length === 0) {
      this.form.markAllAsTouched();
      return;
    }

    // Don't lose an in-progress note that wasn't explicitly added to the history yet.
    let history = this.history;
    if (this.isFollowUp && value.notes && value.telecaller) {
      const alreadyLogged = history.some(entry => entry.notes === value.notes && entry.telecaller === value.telecaller);
      if (!alreadyLogged) {
        history = [...history, this.buildEntryFromForm(value.telecaller, value.notes)];
      }
    }

    const latestEntry = history[history.length - 1];
    const nextFollowUpDisplay = latestEntry?.nextFollowUpDate
      ? `${this.formatDateDisplay(latestEntry.nextFollowUpDate)}${latestEntry.nextFollowUpTime ? ', ' + this.formatTime(latestEntry.nextFollowUpTime) : ''}`
      : (this.data.lead.followUpDate || '');

    const lead: FlowLead = {
      ...this.data.lead,
      telecaller: value.telecaller ?? '',
      branch: value.branch ?? '',
      notes: value.notes ?? '',
      followUpDate: action === 'appointment' ? (value.scheduleDate ?? '') : nextFollowUpDisplay,
      status: action === 'appointment' ? 'Appointment' : 'Follow-Up',
      history,
    };

    this.dialogRef.close({ action, lead, scheduledDate: value.scheduleDate ?? '', scheduledTime: value.scheduleTime ?? '' });
  }
}
