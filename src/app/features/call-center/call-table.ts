import { CallLog, customerNumber, formatCallDuration } from '../../core/telephony/telephony.models';
import { ApiRoutesConstants } from '../../shared/common-services/api-route-constants';
import { TableColumn, TableRow } from '../../shared/models/common-components.model';
import { displayDateTime } from '../../shared/utils/format.util';

const RECORDING_DOWNLOAD = `${ApiRoutesConstants.CALL_LIST}/{id}/recording/download`;

/** "no_answer" -> "No answer" (also the key the shared table's status colours match on, lower-cased). */
const humanize = (value: string | null | undefined): string => {
  const text = String(value ?? '').replace(/_/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
};

const direction = (call: CallLog): string => (call.direction === 'inbound' ? '↙ Inbound' : '↗ Outbound');

/** Recent calls on the Call Center overview. */
export const RECENT_CALL_COLUMNS: TableColumn[] = [
  { key: 'caller', header: 'Caller', type: 'lead', width: '20%', minWidth: 170 },
  { key: 'direction', header: 'Direction', width: '11%', minWidth: 100 },
  { key: 'telecaller', header: 'Telecaller', width: '14%', minWidth: 110 },
  { key: 'status', header: 'Status', type: 'badge', width: '12%', minWidth: 110 },
  { key: 'duration', header: 'Duration', width: '9%', minWidth: 80 },
  { key: 'created_at', header: 'Created At', width: '12%', minWidth: 140 },
  { key: 'recording', header: 'Recording', type: 'recording', width: '22%', minWidth: 200, sortable: false, downloadPath: RECORDING_DOWNLOAD },
];

export function recentCallRows(calls: CallLog[]): TableRow[] {
  return calls.map(call => ({
    id: call.id,
    caller: { name: customerNumber(call) || 'Unknown number', subtitle: call.lead?.name || 'Unknown caller' },
    direction: direction(call),
    telecaller: call.telecaller?.name || 'Unassigned',
    status: humanize(call.status),
    duration: formatCallDuration(call.talk_duration),
    created_at: displayDateTime(call.created_at ?? call.started_at),
    __created_at: call.created_at ?? call.started_at ?? '',
    recording: call.recording_url || '',
  }));
}

/** Full Call History page. */
export const HISTORY_CALL_COLUMNS: TableColumn[] = [
  { key: 'callId', header: 'Call ID', width: '9%', minWidth: 110 },
  { key: 'customer', header: 'Customer', type: 'lead', width: '14%', minWidth: 170 },
  { key: 'direction', header: 'Direction', width: '8%', minWidth: 100 },
  { key: 'branch', header: 'Branch / Franchise', type: 'branch', width: '12%', minWidth: 140 },
  { key: 'telecaller', header: 'Telecaller', width: '10%', minWidth: 110 },
  { key: 'status', header: 'Status', type: 'badge', width: '9%', minWidth: 110 },
  { key: 'outcome', header: 'Outcome', width: '8%', minWidth: 90 },
  { key: 'duration', header: 'Duration', width: '7%', minWidth: 80 },
  { key: 'created_at', header: 'Created At', width: '10%', minWidth: 140 },
  { key: 'recording', header: 'Recording', type: 'recording', width: '13%', minWidth: 200, sortable: false, downloadPath: RECORDING_DOWNLOAD },
];

export function historyCallRows(calls: CallLog[]): TableRow[] {
  return calls.map(call => ({
    id: call.id,
    callId: call.call_id ?? '',
    customer: { name: customerNumber(call) || 'Unknown number', subtitle: call.lead?.name || '' },
    direction: direction(call),
    branch: call.branch ? call.branch.name + (call.branch_type === 'franchise' ? ' (Franchise)' : '') : '',
    telecaller: call.telecaller?.name || 'Unassigned',
    status: humanize(call.status),
    outcome: call.disposition || '',
    duration: formatCallDuration(call.talk_duration),
    created_at: displayDateTime(call.created_at ?? call.started_at),
    __created_at: call.created_at ?? call.started_at ?? '',
    recording: call.recording_url || '',
  }));
}
