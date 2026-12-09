import { CallAlert } from './call-alert.model';

export type AlertKind = 'missed' | 'quality' | 'long' | 'other';

/** Look of each alert type: icon and label (the stylesheet colours the `tone-*` class). */
export const ALERT_KINDS: Record<AlertKind, { icon: string; label: string }> = {
  missed: { icon: 'bi-telephone-x', label: 'Missed call' },
  quality: { icon: 'bi-patch-check', label: 'Quality review' },
  long: { icon: 'bi-hourglass-split', label: 'Long call' },
  other: { icon: 'bi-bell', label: 'Alert' },
};

/** missed / rejected / unassigned -> "missed", otherwise by the title's wording. */
export function alertKind(alert: Pick<CallAlert, 'title'>): AlertKind {
  const title = (alert.title ?? '').toLowerCase();
  if (/missed|not answered|no answer|rejected|unassigned/.test(title)) return 'missed';
  if (title.includes('quality')) return 'quality';
  if (title.includes('long call')) return 'long';
  return 'other';
}

export function isHighPriority(alert: Pick<CallAlert, 'priority'>): boolean {
  return ['high', 'urgent', 'critical'].includes((alert.priority ?? '').toLowerCase());
}

/** "12 min ago", "3 h ago", "2 d ago"; older than a week returns '' (the date is shown beside it). */
export function alertAgo(value: string): string {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000);
  if (!isFinite(minutes) || minutes < 0) return '';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  if (minutes < 10080) return `${Math.floor(minutes / 1440)} d ago`;
  return '';
}
