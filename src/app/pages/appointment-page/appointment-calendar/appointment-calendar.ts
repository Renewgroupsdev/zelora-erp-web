import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnDestroy, OnInit, Output } from '@angular/core';
import { FlowAppointmentRecord, FlowStatus, statusLabel, treatmentNames } from '../../../shared/models/appointment-flow.model';

export type CalendarView = 'month' | 'week' | 'day';

/** Visits that are finished or only a consultation: not drawn on the calendar (it shows scheduled, in progress and cancelled visits). */
const HIDDEN_STATUSES: ReadonlySet<string> = new Set(['Invoiced', 'Converted', 'Consultation Only']);

/** Booking slot length - matches the API's appointments.slot_minutes. */
export const SLOT_MINUTES = 30;
/** Slot row height (px): Day view is taller so each booking shows its details. */
const SLOT_HEIGHT = { week: 30, day: 54 };
const DEFAULT_START_HOUR = 9;
const DEFAULT_END_HOUR = 20;

/** Height (px) of one booking chip; a slot holding several bookings grows to stack them all, one under another. */
const CHIP_HEIGHT = { week: 24, day: 50 };

interface SlotRow { minutes: number; label: string; hourStart: boolean; top: number; height: number }

/** One booking's chip on the slot grid. */
interface PlacedBlock {
  key: string;
  appts: FlowAppointmentRecord[];
  /** Slot start (minutes from midnight). */
  minutes: number;
  top: number;
  height: number;
  left: number;
  width: number;
}

interface DayColumn {
  date: Date;
  iso: string;
  isToday: boolean;
  isPast: boolean;
  count: number;
  placed: PlacedBlock[];
}

/** What the slide-over panel shows: a slot's (or a single) bookings. */
export interface CalendarSelection {
  title: string;
  appointments: FlowAppointmentRecord[];
}

interface MonthCell {
  date: Date;
  iso: string;
  inMonth: boolean;
  isToday: boolean;
  appts: FlowAppointmentRecord[];
}

export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** First and last day the view shows (a month shows the 6 weeks around it), for loading only that range. */
export function calendarRange(view: CalendarView, anchor: Date): { from: Date; to: Date } {
  if (view === 'day') return { from: anchor, to: anchor };
  if (view === 'week') {
    const from = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - anchor.getDay());
    return { from, to: new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6) };
  }
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const from = new Date(first.getFullYear(), first.getMonth(), 1 - first.getDay());
  return { from, to: new Date(from.getFullYear(), from.getMonth(), from.getDate() + 41) };
}

/** The bookings of the period in the title, oldest first: that month (not the greyed days around it), week or day.
 *  Statuses the calendar does not draw are left out, so an export matches the screen. */
export function calendarPeriod(appointments: FlowAppointmentRecord[], view: CalendarView, anchor: Date): { label: string; appointments: FlowAppointmentRecord[] } {
  let { from, to } = calendarRange(view, anchor);
  if (view === 'month') {
    from = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    to = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  }
  const first = toIsoDate(from);
  const last = toIsoDate(to);
  const label = view === 'month' ? anchor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : view === 'week' ? `${first} to ${last}` : first;
  const when = (a: FlowAppointmentRecord) => `${a.appointment_date} ${a.appointment_time ?? ''}`;
  return {
    label,
    appointments: appointments
      .filter(a => !HIDDEN_STATUSES.has(a.status) && a.appointment_date >= first && a.appointment_date <= last)
      .sort((l, r) => when(l).localeCompare(when(r))),
  };
}

function minutesOf(time: string | null | undefined): number | null {
  if (!time) return null;
  const [h, m] = time.split(':').map(Number);
  return Number.isNaN(h) ? null : h * 60 + (m || 0);
}

/**
 * Appointment slot calendar. Month shows each day's bookings; Week / Day lay them out on a 30-minute slot grid
 * (every booking on its own chip, a busy slot growing to stack them). A free slot in the future books a new appointment at that date and time.
 */
@Component({
  selector: 'app-appointment-calendar',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './appointment-calendar.html',
  styleUrl: './appointment-calendar.scss',
})
export class AppointmentCalendar implements OnInit, OnDestroy {
  @Input() appointments: FlowAppointmentRecord[] = [];
  @Input() view: CalendarView = 'week';
  @Input() date = new Date();
  @Input() loading = false;
  /** Free slots are clickable only when the role may add appointments. */
  @Input() canBook = false;

  @Output() viewChange = new EventEmitter<CalendarView>();
  @Output() dateChange = new EventEmitter<Date>();
  @Output() slotSelect = new EventEmitter<{ date: string; time: string }>();
  @Output() appointmentsOpen = new EventEmitter<CalendarSelection>();

  readonly views: { key: CalendarView; label: string }[] = [
    { key: 'month', label: 'Month' },
    { key: 'week', label: 'Week' },
    { key: 'day', label: 'Day' },
  ];
  readonly weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  get slotHeight(): number {
    return this.view === 'day' ? SLOT_HEIGHT.day : SLOT_HEIGHT.week;
  }
  readonly treatmentNames = treatmentNames;
  readonly statusLabel = statusLabel;

  now = new Date();
  private clock?: ReturnType<typeof setInterval>;

  ngOnInit(): void {
    // Keeps the "now" line and the past / bookable slots current.
    this.clock = setInterval(() => (this.now = new Date()), 60_000);
  }

  ngOnDestroy(): void {
    clearInterval(this.clock);
  }

  // ---------------------------------------------------------------- navigation

  get title(): string {
    if (this.view === 'month') return this.date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    if (this.view === 'day') return this.date.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const { from, to } = calendarRange('week', this.date);
    const sameMonth = from.getMonth() === to.getMonth();
    const start = from.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
    const end = to.toLocaleDateString('en-US', sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' });
    return `${start} – ${end}, ${to.getFullYear()}`;
  }

  setView(view: CalendarView): void {
    if (view !== this.view) this.viewChange.emit(view);
  }

  shift(step: 1 | -1): void {
    const d = this.date;
    const next = this.view === 'month' ? new Date(d.getFullYear(), d.getMonth() + step, 1)
      : new Date(d.getFullYear(), d.getMonth(), d.getDate() + step * (this.view === 'week' ? 7 : 1));
    this.dateChange.emit(next);
  }

  goToday(): void {
    this.dateChange.emit(new Date());
  }

  openDay(date: Date): void {
    this.dateChange.emit(date);
    this.viewChange.emit('day');
  }

  // ---------------------------------------------------------------- data per day

  private byDate(): Map<string, FlowAppointmentRecord[]> {
    const map = new Map<string, FlowAppointmentRecord[]>();
    for (const a of this.appointments) {
      if (HIDDEN_STATUSES.has(a.status)) continue; // the calendar shows only open (scheduled / in progress) and cancelled visits
      const list = map.get(a.appointment_date) ?? [];
      list.push(a);
      map.set(a.appointment_date, list);
    }
    map.forEach(list => list.sort((l, r) => (l.appointment_time ?? '').localeCompare(r.appointment_time ?? '')));
    return map;
  }

  get monthCells(): MonthCell[] {
    const { from } = calendarRange('month', this.date);
    const byDate = this.byDate();
    const today = toIsoDate(this.now);
    return Array.from({ length: 42 }, (_, i) => {
      const date = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
      const iso = toIsoDate(date);
      return { date, iso, inMonth: date.getMonth() === this.date.getMonth(), isToday: iso === today, appts: byDate.get(iso) ?? [] };
    });
  }

  /** Grid hours: 9 AM - 8 PM, stretched to fit any booking outside them. */
  private hourRange(days: string[], byDate: Map<string, FlowAppointmentRecord[]>): { start: number; end: number } {
    let start = DEFAULT_START_HOUR;
    let end = DEFAULT_END_HOUR;
    for (const iso of days) {
      for (const a of byDate.get(iso) ?? []) {
        const m = minutesOf(a.appointment_time);
        if (m === null) continue;
        start = Math.min(start, Math.floor(m / 60));
        end = Math.max(end, Math.ceil((m + SLOT_MINUTES) / 60));
      }
    }
    return { start, end: Math.min(24, end) };
  }

  /** Columns + slot rows for the week / day grid (computed once per change detection from one pass). */
  get grid(): { days: DayColumn[]; slots: SlotRow[]; startMin: number; nowTop: number | null } {
    const { from, to } = calendarRange(this.view === 'day' ? 'day' : 'week', this.date);
    const isos: string[] = [];
    const dates: Date[] = [];
    for (let d = new Date(from); d <= to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      dates.push(d);
      isos.push(toIsoDate(d));
    }

    const byDate = this.byDate();
    const { start, end } = this.hourRange(isos, byDate);
    const startMin = start * 60;
    const today = toIsoDate(this.now);

    // Each day's bookings per slot; a slot row is as tall as the busiest day needs to stack its bookings.
    const daySlots = isos.map(iso => this.bySlot(byDate.get(iso) ?? [], startMin));
    const chip = this.view === 'day' ? CHIP_HEIGHT.day : CHIP_HEIGHT.week;
    const slots: SlotRow[] = [];
    let top = 0;
    for (let m = startMin; m < end * 60; m += SLOT_MINUTES) {
      const most = Math.max(0, ...daySlots.map(s => s.get(m)?.length ?? 0));
      const height = Math.max(this.slotHeight, most * chip + 4);
      slots.push({ minutes: m, label: m % 60 === 0 ? this.formatMinutes(m) : '', hourStart: m % 60 === 0, top, height });
      top += height;
    }
    const slotAt = new Map(slots.map(s => [s.minutes, s]));

    const days = dates.map((date, i) => ({
      date,
      iso: isos[i],
      isToday: isos[i] === today,
      isPast: isos[i] < today,
      count: byDate.get(isos[i])?.length ?? 0,
      placed: this.layout(daySlots[i], slotAt, chip),
    }));

    const nowMin = this.now.getHours() * 60 + this.now.getMinutes();
    const nowSlot = slotAt.get(Math.floor(nowMin / SLOT_MINUTES) * SLOT_MINUTES);
    const nowTop = isos.includes(today) && nowSlot
      ? nowSlot.top + ((nowMin - nowSlot.minutes) / SLOT_MINUTES) * nowSlot.height : null;

    return { days, slots, startMin, nowTop };
  }

  /** One day's bookings keyed by their slot start (bookings without a time go in the first slot). */
  private bySlot(list: FlowAppointmentRecord[], startMin: number): Map<number, FlowAppointmentRecord[]> {
    const out = new Map<number, FlowAppointmentRecord[]>();
    for (const appt of list) {
      const m = minutesOf(appt.appointment_time) ?? startMin;
      const slot = Math.floor(m / SLOT_MINUTES) * SLOT_MINUTES;
      out.set(slot, [...(out.get(slot) ?? []), appt]);
    }
    return out;
  }

  /** Every booking gets its own chip, stacked under the others of its slot (as the month view lists them). */
  private layout(bySlot: Map<number, FlowAppointmentRecord[]>, slotAt: Map<number, SlotRow>, chip: number): PlacedBlock[] {
    const placed: PlacedBlock[] = [];
    for (const [minutes, appts] of bySlot) {
      const row = slotAt.get(minutes);
      if (!row) continue;
      appts.forEach((appt, i) => placed.push({
        key: `${appt.id}`, appts: [appt], minutes,
        top: row.top + 2 + i * chip, height: chip - 2, left: 0, width: 100,
      }));
    }
    return placed;
  }

  // ---------------------------------------------------------------- actions

  /** A slot can be booked when it has not started yet. */
  isBookable(day: DayColumn, minutes: number): boolean {
    if (!this.canBook || day.isPast) return false;
    return !day.isToday || minutes + SLOT_MINUTES > this.now.getHours() * 60 + this.now.getMinutes();
  }

  bookSlot(day: DayColumn, minutes: number): void {
    if (!this.isBookable(day, minutes)) return;
    this.slotSelect.emit({ date: day.iso, time: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}` });
  }

  /** Opens the side panel with these bookings, titled by their day and slot. */
  open(appts: FlowAppointmentRecord[], event?: Event): void {
    event?.stopPropagation();
    if (!appts.length) return;
    const first = appts[0];
    const day = new Date(`${first.appointment_date}T00:00:00`)
      .toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    const sameSlot = appts.every(a => a.appointment_time === first.appointment_time);
    this.appointmentsOpen.emit({
      title: sameSlot ? `${day} · ${this.formatTime(first.appointment_time)}` : day,
      appointments: appts,
    });
  }

  // ---------------------------------------------------------------- formatting

  formatMinutes(total: number): string {
    const h = Math.floor(total / 60);
    const m = total % 60;
    return `${h % 12 === 0 ? 12 : h % 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h >= 12 ? 'PM' : 'AM'}`;
  }

  formatTime(time: string | null | undefined): string {
    const m = minutesOf(time);
    return m === null ? '' : this.formatMinutes(m);
  }

  statusClass(status: FlowStatus): string {
    const map: Record<FlowStatus, string> = {
      Scheduled: 'ev-blue', 'In Consultation': 'ev-orange', 'Awaiting Terms': 'ev-orange',
      Invoiced: 'ev-purple', Converted: 'ev-green', 'Consultation Only': 'ev-gray', Cancelled: 'ev-red',
    };
    return map[status] ?? 'ev-gray';
  }

  tooltip(a: FlowAppointmentRecord): string {
    const service = treatmentNames(a) || (a.category ? `${a.category} consultation` : 'Consultation');
    return [`${this.formatTime(a.appointment_time)} · ${a.name}`, a.mobile_no, service, a.branch_name ?? a.branch?.name ?? '', statusLabel(a.status)]
      .filter(Boolean).join('\n');
  }
}
