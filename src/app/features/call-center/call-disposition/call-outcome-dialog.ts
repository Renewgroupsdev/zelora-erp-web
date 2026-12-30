import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AddLeadForm } from '../../../pages/lead-management/add-lead-form/add-lead-form';
import { ApiDataService } from '../../../core/http/api.service';
import { ApiRoutesConstants } from '../../../shared/common-services/api-route-constants';
import { ToastService } from '../../../shared/common-services/toast.service';
import { CallDisposition, CallLog, CallerProfile, DispositionPayload, customerNumber, formatCallDuration } from '../../../core/telephony/telephony.models';
import { TelephonyService } from '../../../core/telephony/telephony.service';
import { CallTimerService } from '../../../core/telephony/call-timer.service';
import { to12Hour } from '../../../shared/utils/format.util';

/** Same "lead" module type used by the Lead Management list (lead-management.ts) to scope
 *  service-category options - kept in sync here so Create Lead offers the same Type list. */
const LEAD_MODULE_TYPE = 2;

/** Outcomes that ask for General / Cool / Hot. */
const TEMPERATURE_CODES = ['follow_up', 'call_back', 'not_interested'];

export interface CallOutcomeDialogData {
  call: CallLog;
  /** Answered calls must get an outcome; unanswered outbound calls may be skipped. */
  required: boolean;
  /** Outcomes left out of the list (the Follow-Ups page hides Wrong Number and Complaint). */
  hiddenCodes?: string[];
}

const ACTION_ICONS: Record<string, string> = {
  follow_up: 'bi-arrow-repeat',
  callback: 'bi-telephone-forward',
  appointment: 'bi-calendar2-check',
  converted: 'bi-person-check',
  invalid: 'bi-x-octagon',
  none: 'bi-chat-left-text',
};

@Component({
  selector: 'app-call-outcome-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule],
  templateUrl: './call-outcome-dialog.html',
  styleUrl: './call-outcome-dialog.scss',
})
export class CallOutcomeDialog implements OnInit {
  readonly data = inject<CallOutcomeDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<CallOutcomeDialog, CallLog | undefined>);
  private readonly dialog = inject(MatDialog);
  private readonly telephony = inject(TelephonyService);
  private readonly timer = inject(CallTimerService);
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);

  readonly call = this.data.call;
  readonly number = customerNumber(this.call);
  /** Seconds of talk time: counts up every second while the call is live, then stays at where it ended. */
  private talkSeconds = Number(this.call.talk_duration ?? 0);
  readonly today = new Date().toISOString().slice(0, 10);
  readonly followUpTypes = [
    { value: 0, label: 'General' },
    { value: 1, label: 'Cool' },
    { value: 2, label: 'Hot' },
  ];

  readonly dispositions = signal<CallDisposition[]>([]);
  /** 45-minute slots of the picked date (GET telephony/leads/{id}/appointment-slots); booked / past ones come back unavailable. */
  readonly slots = signal<{ time: string; available: boolean; reason: string | null }[]>([]);
  readonly slotsLoading = signal(false);
  readonly slotsError = signal('');
  slotMinutes = 45;
  /** Doctors free at the picked slot (optional choice, never required). */
  readonly doctors = signal<{ id: number; name: string }[]>([]);
  readonly doctorsLoading = signal(false);
  doctorId: number | null = null;
  private doctorLookupSeq = 0;
  private slotLookupSeq = 0;
  /** Preloaded as soon as this dialog opens (i.e. the moment the call is answered), so Create
   *  Lead can hand them straight to AddLeadForm instead of it fetching them itself mid-call. */
  sourceOptions: any = [];
  typeOptions: any = [];
  statusOptions: any = [];
  readonly selectedCode = signal<string>('');
  readonly saving = signal(false);
  readonly endingCall = signal(false);
  readonly errors = signal<Record<string, string>>({});
  /** The lead's enquiry and earlier conversations, shown while the telecaller talks (caller card). */
  readonly profile = signal<CallerProfile | null>(null);
  /** Earlier notes: the latest two, or all of them (the page scrolls - the list never gets a scrollbar of its own). */
  readonly showAllNotes = signal(false);
  readonly visibleNotes = computed(() => {
    const notes = this.profile()?.follow_up_notes ?? [];
    return this.showAllNotes() ? notes : notes.slice(0, 2);
  });

  /** The next follow-up as a local Date (the date can arrive as a UTC ISO string, the time as "10:00:00"). */
  nextFollowUpAt(fu: { follow_up_date: string; follow_up_time: string | null }): Date | null {
    const raw = String(fu.follow_up_date ?? '');
    if (!raw) return null;
    let ymd = raw.slice(0, 10);
    if (raw.includes('T')) {
      const d = new Date(raw);
      if (!Number.isNaN(d.getTime())) ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    const [y, m, day] = ymd.split('-').map(Number);
    const [hh, mm] = String(fu.follow_up_time || '10:00').split(':').map(Number);
    return new Date(y, m - 1, day, hh || 0, mm || 0);
  }

  /** The dialog opens as soon as the telecaller answers, so the outcome can be prepared while
   *  still on the call - but the backend refuses to save a disposition before the call ends.
   *  Tracks the live agent state (already polled elsewhere) to know when Save should unlock. */
  readonly callLive = computed(() => {
    const live = this.telephony.activeCall() ?? this.telephony.ringingCall();
    return live?.id === this.call.id;
  });

  durationText(): string {
    if (this.callLive()) this.talkSeconds = this.timer.elapsedSeconds(this.call.connected_at ?? this.call.answered_at ?? this.call.started_at);
    return formatCallDuration(this.talkSeconds);
  }

  readonly selected = computed(() => this.dispositions().find(d => d.code === this.selectedCode()) ?? null);
  readonly action = computed(() => this.selected()?.action ?? 'none');
  readonly showTemperature = computed(() => TEMPERATURE_CODES.includes(this.selectedCode()));
  readonly needsLead = computed(() => ['follow_up', 'callback', 'appointment', 'converted'].includes(this.action()));

  /** The telecaller handling this call / lead: shown (read-only) on the appointment and booked as its counselor. */
  readonly handlingTelecaller = computed(() => this.profile()?.lead?.assigned_to_name ?? this.call.telecaller?.name ?? null);
  readonly hours12 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  readonly minutes5 = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

  get fuHour(): number { return Number(this.followUpTime.slice(0, 2)) % 12 || 12; }
  get fuMinute(): string { return this.followUpTime.slice(3, 5) || '00'; }
  get fuMeridiem(): string { return Number(this.followUpTime.slice(0, 2)) >= 12 ? 'PM' : 'AM'; }

  /** Follow-up time is picked as hour / minute / AM-PM and kept as "HH:mm". */
  setFollowUpTime(part: 'h' | 'm' | 'p', value: string | number): void {
    let hour = this.fuHour;
    let minute = this.fuMinute;
    let meridiem = this.fuMeridiem;
    if (part === 'h') hour = Number(value);
    else if (part === 'm') minute = String(value);
    else meridiem = String(value);
    const h24 = (hour % 12) + (meridiem === 'PM' ? 12 : 0);
    this.followUpTime = `${String(h24).padStart(2, '0')}:${minute}`;
  }

  /** "Appointment Booked" is shown as "Appointment Booking". */
  label(d: CallDisposition): string {
    return d.action === 'appointment' ? 'Appointment Booking' : d.label;
  }

  leadId: number | null = this.call.lead?.id ?? this.call.lead_id ?? null;
  leadName: string | null = this.call.lead?.name ?? null;

  notes = '';
  followUpDate = this.addDays(1);
  followUpTime = '10:00';
  followUpType = 0;
  appointmentDate = this.addDays(1);
  appointmentTime = '';
  appointmentReason = '';

  ngOnInit(): void {
    this.telephony.dispositions().subscribe({
      next: list => {
        // An answered call cannot be "no answer" (the popup also opens the moment an outgoing call is picked up).
        const answered = !!(this.call.answered_at || this.call.connected_at || this.callLive());
        // "Converted to Customer" is not offered here, and an answered call cannot be "no answer".
        // Complaint is not offered either.
        const hidden = ['complaint', ...(this.data.hiddenCodes ?? [])];
        this.dispositions.set(list.filter(d => d.action !== 'converted' && !(answered && d.code === 'no_answer') && !hidden.includes(d.code)));
        if (!answered && list.some(d => d.code === 'no_answer')) this.selectedCode.set('no_answer');
      },
      error: () => this.toast.error('Could not load call outcomes.'),
    });

    this.loadLeadDropdowns();

    this.telephony.getCall(this.call.id).subscribe({
      next: ({ caller }) => this.profile.set(caller),
      error: () => this.profile.set(null),
    });
  }

  private loadLeadDropdowns(): void {
    forkJoin({
      statuses: this.api.GET(ApiRoutesConstants.Status_List_Options).pipe(catchError(() => of(null))),
      sources: this.api.GET(ApiRoutesConstants.Source_List_Options).pipe(catchError(() => of(null))),
      types: this.api.GET(`${ApiRoutesConstants.Type_List_Options}/${LEAD_MODULE_TYPE}`).pipe(catchError(() => of(null))),
    }).subscribe(({ statuses, sources, types }: any) => {
      this.statusOptions = statuses?.data?.data ?? [];
      this.sourceOptions = sources?.data?.data ?? [];
      this.typeOptions = types?.data?.data ?? [];
    });
  }

  icon(d: CallDisposition): string {
    return ACTION_ICONS[d.action] ?? ACTION_ICONS['none'];
  }

  select(code: string): void {
    // "Not Interested" is always Cool; leaving it goes back to General.
    if (code === 'not_interested') this.followUpType = 1;
    else if (this.selectedCode() === 'not_interested') this.followUpType = 0;
    this.selectedCode.set(code);
    this.errors.set({});
    if (this.action() === 'appointment') this.loadSlots();
  }

  /** Loads the slot grid for the appointment date (a slot is free only while a doctor is free); the picked time is cleared. */
  loadSlots(): void {
    const seq = ++this.slotLookupSeq;
    this.appointmentTime = '';
    this.clearDoctors();
    this.slots.set([]);
    this.slotsError.set('');
    if (!this.leadId || !this.appointmentDate) return;
    this.slotsLoading.set(true);
    this.api.GET(`${ApiRoutesConstants.LEAD_VALIDATE}/${this.leadId}/appointment-slots?date=${this.appointmentDate}`).subscribe({
      next: (res: any) => {
        if (seq !== this.slotLookupSeq) return;
        this.slots.set(res?.data ?? []);
        this.slotMinutes = Number(res?.meta?.slot_minutes ?? this.slotMinutes);
        this.slotsLoading.set(false);
      },
      error: (err: any) => {
        if (seq !== this.slotLookupSeq) return;
        this.slotsError.set(err?.error?.message || 'Could not load the appointment slots.');
        this.slotsLoading.set(false);
      },
    });
  }

  selectSlot(slot: { time: string; available: boolean }): void {
    if (!slot.available) return;
    this.appointmentTime = this.appointmentTime === slot.time ? '' : slot.time;
    this.loadDoctors();
  }

  private clearDoctors(): void {
    this.doctorLookupSeq++;
    this.doctorId = null;
    this.doctors.set([]);
    this.doctorsLoading.set(false);
  }

  /** Doctors free at the picked slot, for the optional doctor dropdown. */
  private loadDoctors(): void {
    this.clearDoctors();
    if (!this.leadId || !this.appointmentDate || !this.appointmentTime) return;
    const seq = this.doctorLookupSeq;
    this.doctorsLoading.set(true);
    this.api.GET(`${ApiRoutesConstants.LEAD_VALIDATE}/${this.leadId}/available-doctors?date=${this.appointmentDate}&time=${encodeURIComponent(this.appointmentTime)}`).subscribe({
      next: (res: any) => {
        if (seq !== this.doctorLookupSeq) return;
        this.doctors.set(res?.data ?? []);
        this.doctorsLoading.set(false);
      },
      error: () => {
        if (seq !== this.doctorLookupSeq) return;
        this.doctorsLoading.set(false);
      },
    });
  }

  slotLabel(time: string): string {
    return to12Hour(time) ?? time;
  }

  /** Slots grouped Morning / Afternoon / Evening, each with how many are still free. */
  readonly slotGroups = computed(() =>
    [
      { key: 'morning', label: 'Morning', icon: 'bi-sunrise', from: 0, to: 12 },
      { key: 'afternoon', label: 'Afternoon', icon: 'bi-sun', from: 12, to: 16 },
      { key: 'evening', label: 'Evening', icon: 'bi-moon-stars', from: 16, to: 24 },
    ]
      .map(d => {
        const slots = this.slots().filter(s => { const h = Number(s.time.slice(0, 2)); return h >= d.from && h < d.to; });
        return { ...d, slots, free: slots.filter(s => s.available).length };
      })
      .filter(g => g.slots.length),
  );

  /** "11:15 AM - 12:00 PM" for the picked slot. */
  selectedSlotRange(): string {
    if (!this.appointmentTime) return '';
    const [h, m] = this.appointmentTime.split(':').map(Number);
    const end = new Date(2000, 0, 1, h, m + this.slotMinutes);
    const endText = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
    return `${this.slotLabel(this.appointmentTime)} - ${this.slotLabel(endText)}`;
  }


  /** Unknown caller: create the lead now, then this call and its outcome are linked to it. */
  createLead(): void {
    this.dialog
      .open(AddLeadForm, {
        width: '920px',
        maxWidth: 'calc(100vw - 32px)',
        maxHeight: '92vh',
        autoFocus: false,
        disableClose: true,
        panelClass: 'add-lead-dialog',
        data: {
          mobile_no: this.number,
          sourceOptions: this.sourceOptions,
          typeOptions: this.typeOptions,
          statusOptions: this.statusOptions,
        },
      })
      .afterClosed()
      .subscribe((lead: any) => {
        if (lead?.id) {
          this.leadId = lead.id;
          this.leadName = lead.name;
        }
      });
  }

  skip(): void {
    this.dialogRef.close();
  }

  /** The dialog can cover the dock's own hang-up control while it's open, so it needs its own
   *  way to end the call - the outcome itself can then be picked while the call was live. */
  endCall(): void {
    if (this.endingCall()) return;
    this.endingCall.set(true);
    this.telephony.hangup(this.call.id).subscribe({
      next: () => this.endingCall.set(false),
      error: (err: any) => {
        this.endingCall.set(false);
        this.toast.error(err?.error?.message || 'Could not end the call.');
      },
    });
  }

  /** Save while still on the call: hang up first (the API only takes an outcome for an ended call), then save. */
  save(): void {
    if (this.saving() || this.endingCall()) return;
    if (!this.validate()) return;
    if (!this.callLive()) {
      this.submit();
      return;
    }
    this.endingCall.set(true);
    this.telephony.hangup(this.call.id).subscribe({
      next: () => {
        this.endingCall.set(false);
        this.submit();
      },
      error: (err: any) => {
        this.endingCall.set(false);
        this.toast.error(err?.error?.message || 'Could not end the call.');
      },
    });
  }

  private validate(): boolean {
    if (!this.selected()) {
      this.errors.set({ disposition: 'Choose an outcome.' });
      return false;
    }
    if (this.needsLead() && !this.leadId) {
      this.errors.set({ lead_id: 'Create the lead for this caller first.' });
      return false;
    }
    if (this.action() === 'appointment' && !this.appointmentTime) {
      this.errors.set({ appointment_time: 'Pick a free appointment time.' });
      return false;
    }
    if (!this.notes.trim()) {
      this.errors.set({ notes: 'Notes are required.' });
      return false;
    }
    return true;
  }

  private submit(): void {
    const disposition = this.selected();
    if (!disposition) {
      this.errors.set({ disposition: 'Choose an outcome.' });
      return;
    }
    if (this.needsLead() && !this.leadId) {
      this.errors.set({ lead_id: 'Create the lead for this caller first.' });
      return;
    }

    const payload: DispositionPayload = { disposition: disposition.code, notes: this.notes.trim() || null };
    if (!this.call.lead && this.leadId) payload.lead_id = this.leadId;

    if (disposition.action === 'follow_up' || disposition.action === 'callback') {
      Object.assign(payload, {
        follow_up_date: this.followUpDate,
        follow_up_time: to12Hour(this.followUpTime),
        follow_up_type: this.showTemperature() ? this.followUpType : 0,
      });
    } else if (disposition.action === 'appointment') {
      Object.assign(payload, {
        appointment_date: this.appointmentDate,
        appointment_time: to12Hour(this.appointmentTime),
        doctor_id: this.doctorId,
        appointment_reason: this.appointmentReason.trim() || null,
      });
    }

    // No follow-up is booked for it, but the choice is still recorded.
    if (disposition.code === 'not_interested') payload.follow_up_type = this.followUpType;

    this.saving.set(true);
    this.telephony.saveDisposition(this.call.id, payload).subscribe({
      next: call => {
        this.saving.set(false);
        this.toast.success('Call outcome saved', this.successText(disposition));
        this.dialogRef.close(call);
      },
      error: (err: any) => {
        this.saving.set(false);
        const fieldErrors = err?.error?.errors as Record<string, string[]> | undefined;
        if (fieldErrors) {
          this.errors.set(Object.fromEntries(Object.entries(fieldErrors).map(([k, v]) => [k, v[0]])));
        } else {
          this.toast.error(err?.error?.message || 'Could not save the call outcome.');
        }
      },
    });
  }

  private successText(d: CallDisposition): string {
    switch (d.action) {
      case 'follow_up':
      case 'callback':
        return `Follow-up scheduled for ${this.followUpDate} ${this.followUpTime}.`;
      case 'appointment':
        return `Appointment booked for ${this.appointmentDate} ${this.appointmentTime}.`;
      case 'converted':
        return `${this.leadName ?? 'Lead'} is now a customer.`;
      case 'invalid':
        return `${this.leadName ?? 'Lead'} marked Invalid and returned to Lead Management.`;
      default:
        return d.label;
    }
  }

  private addDays(days: number): string {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return date.toISOString().slice(0, 10);
  }
}
