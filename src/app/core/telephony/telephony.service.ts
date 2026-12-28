import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subject, Subscription, auditTime, catchError, distinctUntilChanged, exhaustMap, map, merge, of, startWith, switchMap, tap, timer } from 'rxjs';
import { SOCKET_ONLY } from '../../shared/common-services/realtime-mode';
import { AuthService } from '../auth/auth.service';
import { ApiDataService } from '../http/api.service';
import { TelephonySocketEvent, TelephonySocketService } from './telephony-socket.service';
import { ApiRoutesConstants } from '../../shared/common-services/api-route-constants';
import {
  AbsentTelecallerAlert,
  AgentState,
  AgentStatus,
  CallAlert,
  CallAlertStatus,
  CallDisposition,
  CallLog,
  CallerProfile,
  DispositionPayload,
  FollowUpLead,
  FollowUpSummary,
  TelecallerRow,
  TelephonyConnectionState,
} from './telephony.models';

/** How often the browser polls the agent state while the WebSocket is down. Also acts as the presence heartbeat. */
const POLL_MS = 3000;

/** Agent state refresh while the WebSocket is live: events drive the UI, this only keeps presence alive
 *  (the server drops a telecaller's presence after 90 s without a request) and catches anything missed. */
const LIVE_HEARTBEAT_MS = 30000;

/** How often the browser polls the missed-call alert feed (WebSocket down / live). */
const ALERT_POLL_MS = 15000;
const LIVE_ALERT_POLL_MS = 60000;

/** Maps a raw `telephony/alerts` row (snake_case) to the camelCase shape the UI works with. */
function toCallAlert(raw: any): CallAlert {
  return {
    id: String(raw.id),
    callId: raw.call_id ?? raw.callId,
    telecallerName: raw.telecaller_name ?? raw.telecaller?.name ?? '',
    branchName: raw.branch_name ?? (raw.branch?.name ? raw.branch.name + (raw.branch_type === 'franchise' ? ' (Franchise)' : '') : ''),
    customerNumber: raw.customer_number ?? raw.caller_number ?? raw.destination_number ?? '',
    status: (raw.status ?? 'no_answer') as CallAlertStatus,
    occurredAt: raw.occurred_at ?? raw.created_at ?? new Date().toISOString(),
    acknowledged: !!(raw.acknowledged ?? raw.acknowledged_at),
  };
}

/**
 * Telecaller call state shared by the dock (incoming popup / live call bar), Lead
 * Management's call buttons and the CRM page. Live updates come over the Reverb WebSocket
 * (TelephonySocketService): every call / agent event re-reads GET /telephony/agents/me at once.
 * The API is still polled - every 30 s as a presence heartbeat while the socket is up, every
 * 3 s (the old behaviour) whenever it is down, so the dock keeps working without Reverb.
 */
@Injectable({ providedIn: 'root' })
export class TelephonyService {
  private readonly api = inject(ApiDataService);
  private readonly auth = inject(AuthService);
  private readonly socket = inject(TelephonySocketService);

  /** true while live events flow over the WebSocket. */
  private readonly socketLive$ = toObservable(computed(() => this.socket.state() === 'connected')).pipe(distinctUntilChanged());
  /** Socket events ask for an immediate re-read (bursts are coalesced). */
  private readonly stateKick$ = new Subject<void>();
  private readonly alertKick$ = new Subject<void>();

  readonly state = signal<AgentState | null>(null);
  readonly ringingCall = computed(() => this.state()?.ringing_call ?? null);
  readonly activeCall = computed(() => this.state()?.active_call ?? null);
  readonly waitingCall = computed(() => this.state()?.waiting_call ?? null);
  readonly pendingDisposition = computed(() => this.state()?.pending_disposition ?? null);
  readonly agentStatus = computed<AgentStatus>(() => this.state()?.agent?.status ?? 'offline');
  readonly isTelecaller = computed(() => !!this.state()?.is_telecaller);
  readonly isSupervisor = computed(() => !!this.state()?.is_supervisor);
  readonly onCall = computed(() => !!this.activeCall() || !!this.ringingCall());

  /** Calls a telecaller didn't handle (missed / rejected / disconnected), for the Missed Calls page. */
  readonly alerts = signal<CallAlert[]>([]);
  readonly connectionState = signal<TelephonyConnectionState>('idle');

  /** Emits a call of mine that just left the live state, so the dock can ask for its outcome. */
  readonly callFinished$ = new Subject<CallLog>();
  /** Emits after an outcome is saved (lead status / follow-up changed), so lists can reload. */
  readonly outcomeSaved$ = new Subject<CallLog>();

  /** A lead changed anywhere (new Meta / website lead, someone started / ended a call on it, assigned ...):
   *  lead lists reload, and a lead someone else is calling greys out. Only flows while the socket is live. */
  readonly leadChanged$ = new Subject<{ lead_id: number; action: string; user_id: number | null }>();
  readonly socketLive = computed(() => this.socket.state() === 'connected');

  private poll?: Subscription;
  private alertPoll?: Subscription;
  private lastLiveCall: CallLog | null = null;
  private dispositionCache?: CallDisposition[];

  /** The simulator has no PBX-side call recording, so we capture the telecaller's own mic
   *  locally while a call is connected and upload it as that call's recording on hangup. */
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private recordingCallId: number | null = null;
  private recordingStartedAt = 0;

  constructor() {
    // Telephony is for staff sessions (users and employee logins); customers never poll it.
    effect(() => (this.auth.isAuthenticated() && this.auth.currentUser()?.login_type !== 'customer' ? this.startPolling() : this.stopPolling()));
    effect(() => this.syncRecording(this.activeCall()));

    // Supervisors also follow their branch / franchise board (calls and agent status of every telecaller there).
    effect(() => {
      const user = this.auth.currentUser();
      if (this.isSupervisor() && this.socket.state() !== 'off' && user?.branch_or_franchise_type && user.branch_or_franchise_id) {
        this.socket.join(`branch.${user.branch_or_franchise_type}.${user.branch_or_franchise_id}`);
      }
    });

    // "Live" in the UI = socket connected; otherwise the polling state set by the alert feed stands.
    effect(() => {
      const socket = this.socket.state();
      if (socket === 'off') return;
      this.connectionState.update(current => (current === 'offline' ? current : socket === 'connected' ? 'live' : 'polling'));
    });
  }

  refresh(): void {
    this.fetchState().subscribe();
  }

  /* ---------------- calls ---------------- */

  dial(target: { lead_id?: number; phone_number?: string; appointment_id?: number }): Observable<CallLog> {
    return this.post(ApiRoutesConstants.CALL_OUTBOUND, target, true);
  }

  answer(callId: number): Observable<CallLog> {
    return this.post(`${ApiRoutesConstants.CALL_LIST}/${callId}/answer`, {}, true);
  }
  reject(callId: number): Observable<CallLog> { return this.control(callId, 'reject'); }
  hangup(callId: number): Observable<CallLog> { return this.control(callId, 'hangup'); }
  hold(callId: number): Observable<CallLog> { return this.control(callId, 'hold'); }
  resume(callId: number): Observable<CallLog> { return this.control(callId, 'resume'); }

  transfer(callId: number, targetUserId: number): Observable<CallLog> {
    return this.control(callId, 'transfer', { target_user_id: targetUserId });
  }

  /** Call + caller card (lead, previous calls, next follow-up). */
  getCall(callId: number): Observable<{ call: CallLog; caller: CallerProfile }> {
    return this.api.GET(`${ApiRoutesConstants.CALL_LIST}/${callId}`).pipe(
      map((res: any) => ({ call: res.data as CallLog, caller: res.caller as CallerProfile }))
    );
  }

  addNote(callId: number, note: string): Observable<unknown> {
    return this.api.POST(`${ApiRoutesConstants.CALL_LIST}/${callId}/notes`, { note });
  }

  saveDisposition(callId: number, payload: DispositionPayload): Observable<CallLog> {
    return this.post(`${ApiRoutesConstants.CALL_LIST}/${callId}/disposition`, payload).pipe(
      tap(call => this.outcomeSaved$.next(call))
    );
  }

  dispositions(): Observable<CallDisposition[]> {
    if (this.dispositionCache) return of(this.dispositionCache);
    return this.api.GET(ApiRoutesConstants.CALL_DISPOSITIONS).pipe(
      map((res: any) => (res?.data ?? []) as CallDisposition[]),
      tap((list: CallDisposition[]) => (this.dispositionCache = list))
    );
  }

  /* ---------------- agents ---------------- */

  setStatus(status: AgentStatus): Observable<unknown> {
    return this.api.POST(ApiRoutesConstants.CALL_AGENT_STATUS, { status }).pipe(tap(() => this.refresh()));
  }

  telecallers(): Observable<TelecallerRow[]> {
    return this.api.GET(ApiRoutesConstants.CALL_AGENT_LIST).pipe(map((res: any) => (res?.data ?? []) as TelecallerRow[]));
  }

  /** Telecallers absent today who still hold open leads (branch manager / admin; empty for other roles). */
  absentAlerts(): Observable<AbsentTelecallerAlert[]> {
    return this.api.GET(ApiRoutesConstants.LEAD_ABSENT_ALERTS).pipe(map((res: any) => (res?.data ?? []) as AbsentTelecallerAlert[]));
  }

  /** `unit` also moves the leads to that branch / franchise. */
  assignLeads(leadIds: number[], assignedTo: number | null, unit: { type: string; id: number } | null = null): Observable<any> {
    return this.api.POST(ApiRoutesConstants.LEAD_ASSIGN, {
      lead_ids: leadIds,
      assigned_to: assignedTo,
      ...(unit ? { branch_type: unit.type, branch_id: unit.id } : {}),
    });
  }

  /** Leads with an open or past follow-up, scoped server-side to what the caller may see
   *  (a telecaller only gets leads assigned to them via `assigned_to`). Each row includes its
   *  recent call history, so the Follow-ups page shows the previous call's outcome directly.
   *  `status_id` and `type` (0 general/1 cool/2 hot) filter server-side against `follow_ups.type`
   *  and `customer_leads.status_id` respectively. */
  followupQueue(params: {
    per_page?: number;
    search?: string;
    status_id?: number;
    /** Branch / franchise key ("branch:9" / "franchise:7"). */
    branch_id?: string;
    type?: number;
  } = {}): Observable<{ leads: FollowUpLead[]; summary: FollowUpSummary | null }> {
    const query = new URLSearchParams();
    if (params.per_page) query.set('per_page', String(params.per_page));
    if (params.search) query.set('search', params.search);
    if (params.status_id) query.set('status_id', String(params.status_id));
    if (params.branch_id) query.set('branch_id', params.branch_id);
    if (params.type !== undefined && params.type !== null) query.set('type', String(params.type));
    const qs = query.toString();

    return this.api.GET(`${ApiRoutesConstants.LEAD_FOLLOWUPS}${qs ? '?' + qs : ''}`).pipe(
      map((res: any) => ({ leads: (res?.data?.data ?? []) as FollowUpLead[], summary: (res?.summary ?? null) as FollowUpSummary | null }))
    );
  }

  /* ---------------- alerts ---------------- */

  /** Marks an alert reviewed. Updates local state right away; the request runs in the background. */
  acknowledgeAlert(alertId: string): void {
    this.alerts.update((list) => list.map((a) => (a.id === alertId ? { ...a, acknowledged: true } : a)));
    this.api.POST(`${ApiRoutesConstants.CALL_ALERT_LIST}/${alertId}/acknowledge`, {}).subscribe();
  }

  /* ---------------- internals ---------------- */

  private control(callId: number, action: string, body: object = {}): Observable<CallLog> {
    return this.post(`${ApiRoutesConstants.CALL_LIST}/${callId}/${action}`, body);
  }

  /**
   * POST, unwrap `data`, then refresh the agent state so the UI reflects the change at once.
   * `userStarted`: the user placed (outgoing) or answered (incoming) this call just now - only such a call may raise the
   * "call recording is unavailable" warning, not a call that was already live when the page was opened.
   */
  private post(path: string, body: object, userStarted = false): Observable<CallLog> {
    return this.api.POST(path, body).pipe(
      map((res: any) => res.data as CallLog),
      tap((call: CallLog) => { if (userStarted && call?.id) this.userStartedCalls.add(call.id); }),
      tap(() => this.refresh())
    );
  }

  private startPolling(): void {
    if (this.poll) return;
    this.connectionState.set('connecting');

    // WebSocket first: my own calls / status and my missed-call escalations (branch board joins in the constructor).
    this.socket.connect(event => this.onSocketEvent(event));
    const user = this.auth.currentUser();
    if (user) {
      this.socket.join(`telecaller.${user.id}`);
      this.socket.join(`branch-head.${user.id}`);
      this.socket.join('leads');
    }

    // Poll interval follows the socket: 30 s heartbeat while live, 3 s while down. timer(0, ...) also re-reads at
    // once whenever the socket (re)connects, so nothing missed during a drop stays stale. SOCKET_ONLY does not apply
    // here: without this read a ringing / transferred call shows only after a reload, and the heartbeat is what keeps a
    // telecaller "available" for transfers (telephony.presence_timeout).
    this.poll = merge(
      this.socketLive$.pipe(switchMap(live => timer(0, live ? LIVE_HEARTBEAT_MS : POLL_MS))),
      this.stateKick$.pipe(auditTime(150)),
    )
      .pipe(exhaustMap(() => this.fetchState()))
      .subscribe();

    this.alertPoll = merge(
      SOCKET_ONLY
        ? this.socketLive$.pipe(switchMap(live => (live ? of(0) : EMPTY)), startWith(0))
        : this.socketLive$.pipe(switchMap(live => timer(0, live ? LIVE_ALERT_POLL_MS : ALERT_POLL_MS))),
      this.alertKick$.pipe(auditTime(150)),
    )
      .pipe(exhaustMap(() => this.fetchAlerts()))
      .subscribe();
  }

  /** A call / agent event re-reads the agent state; a missed-call escalation re-reads the alert feed too. */
  private onSocketEvent(event: TelephonySocketEvent): void {
    if (event.name === 'lead.changed') {
      this.leadChanged$.next(event.data);
      return;
    }
    this.stateKick$.next();
    if (event.name === 'call.alert.created' || event.name === 'call.missed') this.alertKick$.next();
  }

  private stopPolling(): void {
    this.socket.disconnect();
    this.poll?.unsubscribe();
    this.poll = undefined;
    this.state.set(null);
    this.lastLiveCall = null;

    this.alertPoll?.unsubscribe();
    this.alertPoll = undefined;
    this.alerts.set([]);
    this.connectionState.set('idle');
  }

  private fetchState(): Observable<AgentState | null> {
    return this.api.GET(ApiRoutesConstants.CALL_AGENT_ME).pipe(
      map((res: any) => (res?.success ? (res.data as AgentState) : null)),
      tap((state: AgentState | null) => state && this.applyState(state)),
      catchError(() => of(null))
    );
  }

  private fetchAlerts(): Observable<CallAlert[]> {
    return this.api.GET(ApiRoutesConstants.CALL_ALERT_LIST).pipe(
      map((res: any) => ((res?.data ?? []) as any[]).map(toCallAlert)),
      tap((alerts: CallAlert[]) => {
        this.alerts.set(alerts);
        this.connectionState.set(this.socket.state() === 'connected' ? 'live' : 'polling');
      }),
      catchError(() => {
        this.connectionState.set('offline');
        return of(this.alerts());
      })
    );
  }

  private applyState(state: AgentState): void {
    const live = state.active_call ?? state.ringing_call;
    if (this.lastLiveCall && this.lastLiveCall.id !== live?.id) {
      this.callFinished$.next(this.lastLiveCall);
    }
    this.lastLiveCall = live;
    this.state.set(state);
  }

  /* ---------------- microphone recording ---------------- */

  /** True once we've detected the browser can't record here (insecure origin). Read by the dock UI. */
  readonly recordingUnavailable = signal(false);

  /** Calls this browser tab placed or answered (see post()). The recording warning is raised only for these. */
  private readonly userStartedCalls = new Set<number>();

  /** Flags recording as unavailable - and so shows the warning - only when the user just started / answered this call. */
  private markRecordingUnavailable(callId: number): void {
    if (this.userStartedCalls.has(callId)) this.recordingUnavailable.set(true);
  }

  private syncRecording(call: CallLog | null): void {
    const isLive = !!call && (call.status === 'connected' || call.status === 'answered' || call.status === 'hold');
    if (isLive && this.recordingCallId !== call!.id) {
      this.startRecording(call!.id);
    } else if (this.recordingCallId !== null && (!isLive || call!.id !== this.recordingCallId)) {
      this.stopRecording();
    }
  }

  private startRecording(callId: number): void {
    if (!window.isSecureContext) {
      // getUserMedia/MediaRecorder are disabled by every browser on plain HTTP unless the
      // host is localhost — this is a browser security policy, not something we can code around.
      // Serve the app over HTTPS (even a self-signed/internal cert) to fix this for real.
      console.warn(
        `[telephony] Microphone recording unavailable: getUserMedia/MediaRecorder requires a secure ` +
        `context (https, or http://localhost). This page is served over ${window.location.origin}, ` +
        `so this call will not be recorded.`
      );
      this.markRecordingUnavailable(callId);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      this.markRecordingUnavailable(callId);
      return;
    }

    navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
      // The call may already have moved on by the time the mic permission prompt resolves.
      const call = this.activeCall();
      const stillLive = call?.id === callId && (call.status === 'connected' || call.status === 'answered' || call.status === 'hold');
      if (!stillLive) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }

      this.recordingUnavailable.set(false);
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
      this.recordedChunks = [];
      this.mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      this.recordingCallId = callId;
      this.recordingStartedAt = Date.now();

      this.mediaRecorder.ondataavailable = (event: BlobEvent) => {
        if (event.data.size > 0) this.recordedChunks.push(event.data);
      };
      this.mediaRecorder.onstop = () => stream.getTracks().forEach(track => track.stop());

      this.mediaRecorder.start();
    }).catch((err) => {
      console.warn('[telephony] Microphone permission denied or unavailable:', err?.message ?? err);
      this.markRecordingUnavailable(callId);
    });
  }

  private stopRecording(): void {
    const callId = this.recordingCallId;
    const recorder = this.mediaRecorder;
    const durationSeconds = Math.max(0, Math.round((Date.now() - this.recordingStartedAt) / 1000));

    this.recordingCallId = null;
    this.mediaRecorder = null;
    if (!recorder || callId === null) return;

    recorder.addEventListener('stop', () => {
      const blob = new Blob(this.recordedChunks, { type: recorder.mimeType || 'audio/webm' });
      this.recordedChunks = [];
      if (blob.size > 0) this.uploadRecording(callId, blob, durationSeconds);
    }, { once: true });

    if (recorder.state !== 'inactive') recorder.stop();
  }

  private uploadRecording(callId: number, blob: Blob, durationSeconds: number): void {
    const extension = blob.type.includes('ogg') ? 'ogg' : 'webm';
    const form = new FormData();
    form.append('recording', blob, `call-${callId}.${extension}`);
    form.append('duration', String(durationSeconds));

    this.api.POST(`${ApiRoutesConstants.CALL_LIST}/${callId}/recording`, form).subscribe({ error: () => undefined });
  }
}
