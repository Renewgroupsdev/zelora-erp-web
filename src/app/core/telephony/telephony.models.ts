/** Shapes returned by the Laravel /api/telephony endpoints. */

export type AgentStatus = 'offline' | 'available' | 'ringing' | 'on_call' | 'wrap_up' | 'busy' | 'break' | 'away';

/** Statuses the telecaller can pick themselves (ringing / on_call / wrap_up are set by the system). */
export const SELECTABLE_AGENT_STATUSES: { value: AgentStatus; label: string }[] = [
  { value: 'available', label: 'Available' },
  { value: 'break', label: 'On Break' },
  { value: 'busy', label: 'Busy' },
  { value: 'away', label: 'Away' },
  { value: 'offline', label: 'Offline' },
];

export const AGENT_STATUS_LABELS: Record<AgentStatus, string> = {
  offline: 'Offline',
  available: 'Available',
  ringing: 'Ringing',
  on_call: 'On Call',
  wrap_up: 'Wrap-up',
  busy: 'Busy',
  break: 'On Break',
  away: 'Away',
};

export type CallStatus =
  | 'initiated' | 'ringing' | 'connected' | 'hold' | 'waiting' | 'answered'
  | 'completed' | 'missed' | 'rejected' | 'no_answer' | 'busy' | 'failed';

export const LIVE_CALL_STATUSES: CallStatus[] = ['initiated', 'ringing', 'connected', 'hold', 'waiting'];

export interface CallLead {
  id: number;
  name: string;
  mobile_no: string;
  branch_type?: 'branch' | 'franchise' | null;
  branch_id?: number | null;
  status_id?: number;
  status_name?: string;
  assigned_to?: number | null;
  assigned_to_name?: string | null;
  assigned_to_emp_code?: string | null;
  source_name?: string;
  service_category_name?: string;
  service_request_name?: string | null;
  /** The customer's enquiry (form message / Meta form answer). */
  reason?: string | null;
  gender?: string | null;
  location?: string | null;
  branch_name?: string | null;
}

export interface CallLog {
  id: number;
  call_id: string;
  direction: 'inbound' | 'outbound';
  status: CallStatus;
  caller_number: string;
  destination_number: string | null;
  employee_id: number | null;
  branch_type?: 'branch' | 'franchise' | null;
  branch_id: number | null;
  lead?: CallLead | null;
  lead_id?: number | null;
  telecaller?: { id: number; name: string } | null;
  branch?: { id: number; name: string } | null;
  started_at?: string | null;
  ringing_at?: string | null;
  answered_at?: string | null;
  connected_at?: string | null;
  ended_at?: string | null;
  talk_duration?: number;
  hold_duration?: number;
  disposition?: string | null;
  disposed_at?: string | null;
  notes?: string | null;
  recording_url?: string | null;
  created_at?: string | null;
}

export interface AgentState {
  agent: { status: AgentStatus; current_call_id: number | null; last_seen_at: string | null };
  is_telecaller: boolean;
  is_supervisor: boolean;
  endpoint: string | null;
  ringing_call: CallLog | null;
  active_call: CallLog | null;
  /** A customer parked specifically for this telecaller (sticky routing), waiting for
   *  them to free up. Shown even while they're on another call. */
  waiting_call: CallLog | null;
  pending_disposition: CallLog | null;
  ring_timeout: number;
}

export interface CallerProfile {
  lead: CallLead | null;
  is_known: boolean;
  recent_calls: CallLog[];
  next_follow_up: { follow_up_date: string; follow_up_time: string | null; type: number } | null;
  /** Notes of earlier conversations with this lead, newest first. */
  follow_up_notes?: { id: number; notes: string; telecaller: string | null; created_at: string; follow_up_at?: string | null }[];
}

/** `invalid` (Wrong Number): the lead goes back to Lead Management as Invalid. */
export type DispositionAction = 'none' | 'follow_up' | 'callback' | 'appointment' | 'converted' | 'invalid';

export interface CallDisposition {
  id: number;
  code: string;
  label: string;
  action: DispositionAction;
  requires_note: boolean;
}

export interface DispositionPayload {
  disposition: string;
  notes?: string | null;
  lead_id?: number | null;
  follow_up_date?: string | null;
  follow_up_time?: string | null;
  /** 0 general, 1 cool, 2 hot */
  follow_up_type?: number | null;
  appointment_date?: string | null;
  appointment_time?: string | null;
  counselor_id?: number | null;
  /** Optional: a doctor free at the picked slot; none = any. */
  doctor_id?: number | null;
  appointment_reason?: string | null;
}

export interface TelecallerRow {
  id: number;
  name: string;
  phone_no: string | null;
  /** A franchise's name reads "Name (Franchise)". */
  branch: { type: 'branch' | 'franchise'; id: number; key: string; name: string } | null;
  status: AgentStatus;
  assigned_leads_count: number;
  status_changed_at: string | null;
  current_call: Pick<CallLog, 'id' | 'call_id' | 'direction' | 'status' | 'caller_number' | 'destination_number'> | null;
  /** Today's attendance: `absent` = Absent / On Leave, or not checked in by the cut-off time. */
  attendance?: { state: TelecallerAttendanceState; absent: boolean; check_in: string | null } | null;
}

export type TelecallerAttendanceState = 'on_duty' | 'checked_out' | 'on_leave' | 'absent' | 'not_checked_in' | 'no_employee';

export const ATTENDANCE_LABELS: Record<TelecallerAttendanceState, string> = {
  on_duty: 'Present',
  checked_out: 'Checked out',
  on_leave: 'On leave',
  absent: 'Absent',
  not_checked_in: 'Not checked in',
  no_employee: 'No attendance',
};

/** A telecaller absent today who still holds open leads (GET telephony/leads/absent-alerts). */
export interface AbsentTelecallerAlert {
  telecaller_id: number;
  telecaller_name: string;
  state: TelecallerAttendanceState;
  date: string;
  leads_count: number;
  due_today: number;
  lead_ids: number[];
}

export interface CallReportSummary {
  from: string;
  to: string;
  total_calls: number;
  inbound: number;
  outbound: number;
  answered: number;
  missed: number;
  not_connected: number;
  talk_seconds: number;
  avg_talk_seconds: number;
  avg_ring_seconds: number;
  follow_ups: number;
  appointments: number;
  conversions: number;
  answer_rate: number;
  conversion_rate: number;
}

/** One caller-history entry (a past call's outcome/notes) as returned with a follow-up lead. */
export interface CallerHistoryEntry {
  id: number;
  notes: string | null;
  call_record: string | null;
  created_at: string;
  telecaller: { id: number; name: string; emp_code?: string | null } | null;
}

/** A lead with an open or past follow-up, as returned by GET /telephony/leads/followups. */
/** Stat-card counts the follow-up list API sends with the rows (GET telephony/leads/followups -> summary). */
export interface FollowUpSummary {
  total_leads: number;
  total_follow_ups: number;
  due_today: number;
  completed: number;
  appointments: number;
}

export interface NillCardVisit {
  appointment_id: number;
  date: string | null;
  time: string | null;
  branch: string | null;
  doctor: string | null;
  treatments: string[];
  fee: number;
  is_free: boolean;
}

export interface FollowUpLead {
  id: number;
  name: string;
  updated_at?: string | null;
  created_at?: string | null;
  mobile_no: string;
  gender: string | null;
  reason: string | null;
  source_name: string | null;
  service_category_name: string | null;
  service_request_name: string | null;
  status_name: string | null;
  /** Branch / franchise display name (a franchise reads "Name (Franchise)"). */
  branch_name: string | null;
  branch_type?: 'branch' | 'franchise' | null;
  branch_id?: number | null;
  assigned_to: number | null;
  assigned_to_name: string | null;
  /** HR employee code (hr_employees.emp_code) of the assigned telecaller. */
  assigned_to_emp_code?: string | null;
  assigned_to_photo?: string | null;
  next_follow_up_at: string | null;
  last_contacted_at: string | null;
  follow_ups_count: number;
  /** 0 general / 1 cool / 2 hot - the most recent follow-up logged for this lead. */
  follow_up_type: number | null;
  caller_histories: CallerHistoryEntry[];
  /** The latest Nill Card (Consultation Only) visit of this person, when their number has one. */
  nill_card?: NillCardVisit | null;
  /** Someone is on a call with this lead (or writing its outcome); null when nobody is. */
  on_call?: { user_id: number; name: string | null; status: 'on_call' | 'wrap_up'; since: string | null } | null;
}

export interface LeadWorkStats {
  assigned: number;
  never_contacted: number;
  follow_ups_today: number;
  follow_ups_overdue: number;
}

/** Outcomes surfaced on the Missed Calls page - a subset of CallStatus plus mid-call drops. */
export type CallAlertStatus = 'no_answer' | 'rejected' | 'busy' | 'failed' | 'disconnected';

/** A call a telecaller didn't handle, shown to branch heads until acknowledged. */
export interface CallAlert {
  id: string;
  callId: number;
  telecallerName: string;
  branchName: string;
  customerNumber: string;
  status: CallAlertStatus;
  occurredAt: string;
  acknowledged: boolean;
}

/** State of the live feed backing TelephonyService.alerts(). */
export type TelephonyConnectionState = 'idle' | 'connecting' | 'live' | 'polling' | 'offline';

export function formatCallDuration(seconds: number | null | undefined): string {
  const value = Math.max(0, Math.floor(Number(seconds ?? 0)));
  const h = Math.floor(value / 3600);
  const m = Math.floor((value % 3600) / 60);
  const s = value % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Number to show for the other party of a call. */
export function customerNumber(call: Pick<CallLog, 'direction' | 'caller_number' | 'destination_number'>): string {
  return (call.direction === 'inbound' ? call.caller_number : call.destination_number) ?? '';
}

/** Badge colour for a call status or an agent status. */
export function callStatusClass(status: string): string {
  if (['completed', 'connected', 'answered', 'available'].includes(status)) return 'success';
  if (['missed', 'rejected', 'failed', 'no_answer', 'busy', 'offline'].includes(status)) return 'danger';
  if (['ringing', 'initiated', 'hold', 'waiting', 'on_call', 'wrap_up'].includes(status)) return 'warning';
  return 'neutral';
}

export function callStatusLabel(status: string): string {
  if (status === 'initiated') return 'Initiated';
  if (status === 'ringing') return 'Ringing';
  if (status === 'connected') return 'Connected';
  if (status === 'hold') return 'On Hold';
  if (status === 'waiting') return 'Waiting for Telecaller';
  if (status === 'completed') return 'Completed';
  if (status === 'missed') return 'Missed';
  if (status === 'rejected') return 'Rejected';
  if (status === 'no_answer') return 'No Answer';
  if (status === 'busy') return 'Busy';
  if (status === 'failed') return 'Failed';
  if (status === 'disconnected') return 'Disconnected';
  return status;
}

export function agentStatusLabel(status: AgentStatus): string {
  return AGENT_STATUS_LABELS[status] ?? status;
}

export function agentStatusClass(status: AgentStatus): string {
  if (['available'].includes(status)) return 'success';
  if (['offline', 'busy', 'break', 'away'].includes(status)) return 'danger';
  if (['ringing', 'on_call', 'wrap_up'].includes(status)) return 'warning';
  return 'neutral';
}

export function isLiveCallStatus(status: CallStatus): boolean {
  return LIVE_CALL_STATUSES.includes(status);
}

export function isSelectableAgentStatus(status: AgentStatus): boolean {
  return SELECTABLE_AGENT_STATUSES.some((s) => s.value === status);
}

export function isSelectableAgentStatusLabel(label: string): boolean {
  return SELECTABLE_AGENT_STATUSES.some((s) => s.label === label);
}
