import { CommonModule } from '@angular/common';
import { Component, EventEmitter, HostListener, Input, OnInit, Output, inject } from '@angular/core';
import {
  CallLog,
  CallerProfile,
  LIVE_CALL_STATUSES,
  callStatusClass,
  customerNumber,
  formatCallDuration,
} from '../../../core/telephony/telephony.models';
import { ApiDataService } from '../../../core/http/api.service';
import { TelephonyService } from '../../../core/telephony/telephony.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import { ApiRoutesConstants } from '../../../shared/common-services/api-route-constants';
import { CallRecordingPlayer } from '../../../shared/components/call-recording-player/call-recording-player';
import { CanActionDirective } from '../../../shared/directives/can-action.directive';

/** One step of the call's journey (started -> ringing -> answered -> ended -> outcome logged). */
interface TimelineStep {
  icon: string;
  label: string;
  at: string;
  note?: string;
  tone: 'done' | 'good' | 'bad';
}

/** A note written on the call, from the full call record. */
interface CallNoteView { id: number; note: string; created_at: string; user?: { name: string } | null }

/** An escalation raised by the call (missed / rejected / unassigned / long / quality review). */
interface CallAlertView { id: number; title: string; message: string; status: string; triggered_at: string }

/** Who the call was offered to and what they did with it. */
interface AssignmentView {
  id: number;
  assignment_type?: string | null;
  status?: string | null;
  assigned_at?: string | null;
  accepted_at?: string | null;
  rejected_at?: string | null;
  ended_at?: string | null;
  employee?: { name: string } | null;
}

/** One raw telephony event (ringing, answered, hold, hangup...). */
interface CallEventView { id: number; event_type: string; event_time: string }

/**
 * Detail modal for one call record: summary and timing, the call's journey, the customer card, earlier calls,
 * notes, the recording (play + download) and a shortcut to log its outcome.
 * The list row already has the basics, so the modal opens at once and the rest (customer, notes, alerts) loads in.
 */
@Component({
  selector: 'app-call-details',
  standalone: true,
  imports: [CommonModule, CanActionDirective, CallRecordingPlayer],
  templateUrl: './call-details.html',
  styleUrl: './call-details.scss',
})
export class CallDetails implements OnInit {
  @Input({ required: true }) call!: CallLog;

  @Output() closed = new EventEmitter<void>();
  @Output() logOutcome = new EventEmitter<CallLog>();

  private readonly telephony = inject(TelephonyService);
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);

  readonly customerNumber = customerNumber;
  readonly formatDuration = formatCallDuration;
  readonly statusClass = callStatusClass;

  loading = true;
  failed = false;
  /** The full record: the list row plus notes, alerts and the call's disposition. */
  full: (CallLog & {
    call_notes?: CallNoteView[];
    alerts?: CallAlertView[];
    assignments?: AssignmentView[];
    provider?: string | null;
    provider_status?: string | null;
    external_call_id?: string | null;
    extension?: string | null;
    route_attempts?: number | null;
    ring_duration?: number | null;
  }) | null = null;
  caller: CallerProfile | null = null;
  copied = false;

  /** Raw event log: fetched the first time the section is opened. */
  eventsOpen = false;
  eventsLoading = false;
  events: CallEventView[] | null = null;

  ngOnInit(): void {
    this.telephony.getCall(this.call.id).subscribe({
      next: ({ call, caller }) => {
        this.full = call;
        this.caller = caller;
        this.loading = false;
      },
      error: () => {
        this.loading = false;
        this.failed = true;
      },
    });
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closed.emit();
  }

  /** Everything below prefers the fresh full record and falls back to the list row. */
  get data(): CallLog {
    return this.full ?? this.call;
  }

  get canLogOutcome(): boolean {
    return !this.data.disposed_at && !LIVE_CALL_STATUSES.includes(this.data.status);
  }

  get downloadPath(): string {
    return `${ApiRoutesConstants.CALL_LIST}/${this.call.id}/recording/download`;
  }

  get statusLabel(): string {
    return this.humanize(this.data.status);
  }

  get outcomeLabel(): string {
    return this.humanize(this.data.disposition) || 'Not logged';
  }

  get branchLabel(): string {
    const branch = this.data.branch?.name;
    if (!branch) return '';
    return this.data.branch_type === 'franchise' && !/franchise/i.test(branch) ? `${branch} (Franchise)` : branch;
  }

  /** The customer card: the freshly loaded profile, else the lead the list row came with. */
  get lead() {
    return this.caller?.lead ?? this.data.lead ?? null;
  }

  get initial(): string {
    const text = (this.lead?.name || customerNumber(this.data) || '?').trim();
    return text.charAt(0).toUpperCase();
  }

  /** Seconds the customer waited for someone to pick up. */
  get ringSeconds(): number | null {
    return this.between(this.data.ringing_at ?? this.data.started_at, this.data.answered_at);
  }

  /** Start to end, including ringing and hold. */
  get totalSeconds(): number | null {
    return this.between(this.data.started_at, this.data.ended_at);
  }

  get timeline(): TimelineStep[] {
    const call = this.data;
    const steps: TimelineStep[] = [];
    const add = (icon: string, label: string, at: string | null | undefined, tone: TimelineStep['tone'] = 'done', note?: string) => {
      if (at) steps.push({ icon, label, at, tone, note });
    };

    add('bi-telephone-outbound', call.direction === 'inbound' ? 'Call received' : 'Call placed', call.started_at);
    if (call.ringing_at && call.ringing_at !== call.started_at) add('bi-bell', 'Ringing', call.ringing_at);
    add('bi-telephone-inbound', 'Answered', call.answered_at, 'good', this.ringSeconds != null ? `after ${this.formatDuration(this.ringSeconds)} of ringing` : undefined);
    if (call.connected_at && call.connected_at !== call.answered_at) add('bi-link-45deg', 'Connected', call.connected_at, 'good');
    const unanswered = !call.answered_at && ['missed', 'rejected', 'no_answer', 'busy', 'failed'].includes(call.status);
    add(unanswered ? 'bi-telephone-x' : 'bi-telephone-x-fill', unanswered ? this.statusLabel : 'Call ended', call.ended_at, unanswered ? 'bad' : 'done',
      call.talk_duration ? `${this.formatDuration(call.talk_duration)} talk time` : undefined);
    add('bi-check2-circle', 'Outcome logged', call.disposed_at, 'good', call.disposition ? this.humanize(call.disposition) : undefined);

    return steps;
  }

  /** Call back the customer (completed, missed or rejected calls - not while it is still live). */
  get canCallBack(): boolean {
    return !!customerNumber(this.data) && !LIVE_CALL_STATUSES.includes(this.data.status) && !this.telephony.onCall();
  }

  callBack(): void {
    const number = customerNumber(this.data);
    if (!number) return;
    this.telephony.dial({ phone_number: number }).subscribe({
      next: () => this.closed.emit(),
      error: (error: any) => this.toast.error(error?.error?.message || 'Outbound call failed.'),
    });
  }

  /** Every note shown in the Notes card, so the count matches what is on screen. */
  get notesCount(): number {
    return this.notes.length + (this.data.notes ? 1 : 0) + this.conversationNotes.length;
  }

  get recentCalls(): CallLog[] {
    return (this.caller?.recent_calls ?? []).filter(call => call.id !== this.call.id).slice(0, 4);
  }

  get notes(): CallNoteView[] {
    return this.full?.call_notes ?? [];
  }

  get alerts(): CallAlertView[] {
    return this.full?.alerts ?? [];
  }

  get assignments(): AssignmentView[] {
    return this.full?.assignments ?? [];
  }

  /** Notes from earlier conversations with this lead (kept on the lead, not on this call). */
  get conversationNotes() {
    return (this.caller?.follow_up_notes ?? []).slice(0, 3);
  }

  /** What happened to one routing attempt, in a few words. */
  assignmentOutcome(assignment: AssignmentView): string {
    if (assignment.rejected_at) return 'Rejected';
    if (assignment.accepted_at) return 'Accepted';
    return this.humanize(assignment.status) || 'Offered';
  }

  assignmentTone(assignment: AssignmentView): string {
    if (assignment.rejected_at) return 'danger';
    if (assignment.accepted_at) return 'success';
    return 'neutral';
  }

  toggleEvents(): void {
    this.eventsOpen = !this.eventsOpen;
    if (!this.eventsOpen || this.events || this.eventsLoading) return;
    this.eventsLoading = true;
    (this.api.GET(`${ApiRoutesConstants.CALL_LIST}/${this.call.id}/events`) as import('rxjs').Observable<any>).subscribe({
      next: res => {
        this.events = (res?.data ?? []) as CallEventView[];
        this.eventsLoading = false;
      },
      error: () => {
        this.events = [];
        this.eventsLoading = false;
      },
    });
  }

  copyCallId(): void {
    if (!this.data.call_id || !navigator.clipboard) return;
    void navigator.clipboard.writeText(this.data.call_id).then(() => {
      this.copied = true;
      setTimeout(() => (this.copied = false), 1500);
    });
  }

  /** "no_answer" -> "No answer"; empty stays empty. */
  humanize(value: string | null | undefined): string {
    const text = String(value ?? '').replace(/_/g, ' ').trim();
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
  }

  private between(from?: string | null, to?: string | null): number | null {
    if (!from || !to) return null;
    const seconds = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000);
    return isFinite(seconds) && seconds >= 0 ? seconds : null;
  }
}
