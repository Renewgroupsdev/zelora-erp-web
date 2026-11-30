import { Component, computed, effect, ElementRef, signal, viewChild, ViewEncapsulation } from '@angular/core';
import { AppointmentsData } from '../../../../shared/models/dashboard.model';
import { axisLabel, niceScale, smoothPath } from '../dash-chart.util';
import { DashCard } from '../dash-card/dash-card';
import { DashWidget } from '../dash-widget';

/** Visit statuses in workflow order, each with its own line colour. Unknown statuses fall back to grey. */
const STATUSES: { key: string; label: string; color: string }[] = [
  { key: 'scheduled', label: 'Scheduled', color: '#2f7bf5' },
  { key: 'consultation only', label: 'Consultation', color: '#8b5cf6' },
  { key: 'awaiting terms', label: 'Awaiting terms', color: '#f59e0b' },
  { key: 'invoiced', label: 'Invoiced', color: '#14b8a6' },
  { key: 'converted', label: 'Converted', color: '#16a34a' },
  { key: 'cancelled', label: 'Cancelled', color: '#ef4444' },
];
const OTHER_COLOR = '#94a3b8';
/** Statuses left off the chart and legend (their visits are not counted here). */
const SKIPPED = new Set(['in consultation']);

/** Chart canvas: the width follows the card (1 unit = 1 px, so text keeps its size), the height is fixed. */
const DEFAULT_W = 440;
const MIN_W = 260;
const H = 210;
const PAD = { l: 34, r: 16, t: 18, b: 34 };
const TIP_W = 168;

interface Col { key: string; label: string; long: string; show: boolean }
interface Point { x: number; y: number; v: number }
interface StatusLine { key: string; label: string; color: string; total: number; values: number[]; pts: Point[]; line: string; area: string }

/**
 * Today's schedule as a smooth line per visit status across the clinic hours (9 am - 7 pm at least), each status in its
 * own colour. The legend switches a status on and off; hovering an hour opens a card with that hour's visits by
 * status; a line below the chart names the busiest hour.
 */
@Component({
  selector: 'app-appointments-widget',
  standalone: true,
  imports: [DashCard],
  templateUrl: './appointments-widget.html',
  styleUrl: './appointments-widget.scss',
  // Rules are scoped under .dash-page like the page sheet, so they are not encapsulated either.
  encapsulation: ViewEncapsulation.None,
})
export class AppointmentsWidget extends DashWidget<AppointmentsData> {
  protected readonly key = 'appointments' as const;

  readonly height = H;
  readonly baseline = H - PAD.b;
  readonly plotLeft = PAD.l;
  readonly plotTop = PAD.t;

  readonly hidden = signal(new Set<string>());
  readonly hover = signal<number | null>(null);

  /** The element the chart is drawn into; its measured width is the chart's width. */
  private readonly plot = viewChild<ElementRef<HTMLElement>>('plot');
  readonly width = signal(DEFAULT_W);
  readonly plotRight = computed(() => this.width() - PAD.r);

  constructor() {
    super();
    effect(onCleanup => {
      const el = this.plot()?.nativeElement;
      if (!el || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(([entry]) => this.width.set(Math.max(MIN_W, Math.round(entry.contentRect.width))));
      observer.observe(el);
      onCleanup(() => observer.disconnect());
    });
  }

  /** The visits of the selected range per column (hour of day for a single day, else day or month) per status. */
  private readonly grid = computed(() => {
    const v = this.data()?.visits;
    const unit = v?.granularity ?? 'hour';
    const counts = new Map<string, Map<string, number>>();
    const seen: number[] = [];
    for (const r of v?.rows ?? []) {
      const status = statusKey(r.status);
      if (SKIPPED.has(status)) continue;
      const perCol = counts.get(status) ?? new Map<string, number>();
      perCol.set(r.key, (perCol.get(r.key) ?? 0) + r.count);
      counts.set(status, perCol);
      if (unit === 'hour') seen.push(Number(r.key));
    }
    if (!counts.size) return { unit, cols: [] as Col[], counts };

    let cols: Col[];
    if (unit === 'hour') {
      const from = Math.min(9, ...seen);
      const to = Math.max(19, ...seen);
      cols = Array.from({ length: to - from + 1 }, (_, i) => from + i).map(h => ({ key: String(h), label: hourLabel(h), long: longHour(h), show: true }));
    } else {
      const buckets = v?.buckets ?? [];
      const every = Math.max(1, Math.ceil(buckets.length / 10));
      cols = buckets.map((b, i) => ({ key: b.key, label: b.label, long: b.label, show: i % every === 0 || i === buckets.length - 1 }));
    }
    return { unit, cols, counts };
  });

  /** What one column stands for: "hour", "day" or "month". */
  readonly unit = computed(() => this.grid().unit);

  readonly hours = computed(() => this.grid().cols);

  /** Every visit status, in workflow order (plus any other status seen today), with its count per hour; zero when it has no visits. */
  readonly series = computed(() => {
    const { cols, counts } = this.grid();
    const known = STATUSES.map(s => s.key);
    const extra = [...counts.keys()].filter(k => !known.includes(k)).map(k => ({ key: k, label: titleCase(k), color: OTHER_COLOR }));
    return [...STATUSES, ...extra].map(s => {
      const values = cols.map(c => counts.get(s.key)?.get(c.key) ?? 0);
      return { ...s, values, total: values.reduce((a, b) => a + b, 0) };
    });
  });

  readonly total = computed(() => this.series().reduce((sum, s) => sum + s.total, 0));

  readonly chart = computed(() => {
    const hours = this.grid().cols;
    const lines = this.series().filter(s => !this.hidden().has(s.key));
    const { top, ticks } = niceScale(Math.max(0, ...lines.flatMap(s => s.values)), true);
    const iw = this.width() - PAD.l - PAD.r;
    const ih = H - PAD.t - PAD.b;
    const n = hours.length;
    const xAt = (i: number) => (n === 1 ? PAD.l + iw / 2 : PAD.l + (iw * i) / (n - 1));

    // Statuses without visits are drawn first (flat on the axis), so the busy ones sit on top of them.
    const drawn: StatusLine[] = [...lines].sort((a, b) => Number(a.total > 0) - Number(b.total > 0)).map(s => {
      const pts = s.values.map((v, i) => ({ x: xAt(i), y: PAD.t + ih - (v / top) * ih, v }));
      const line = smoothPath(pts);
      return { ...s, pts, line, area: pts.length ? `${line} L${pts[pts.length - 1].x},${H - PAD.b} L${pts[0].x},${H - PAD.b} Z` : '' };
    });

    return {
      drawn,
      xs: hours.map((_, i) => xAt(i)),
      step: n > 1 ? iw / (n - 1) : iw,
      ih,
      grid: ticks.map(v => ({ v, y: PAD.t + ih - (v / top) * ih, label: axisLabel(v) })),
    };
  });

  /** The card for the hour under the pointer: its visits by status. */
  readonly tip = computed(() => {
    const i = this.hover();
    const c = this.chart();
    if (i === null || c.xs[i] === undefined) return null;
    const items = this.series().filter(s => s.values[i] > 0).map(s => ({ label: s.label, color: s.color, value: s.values[i], hidden: this.hidden().has(s.key) }));
    const total = items.reduce((sum, it) => sum + it.value, 0);
    return {
      i, x: c.xs[i], hour: this.grid().cols[i].long, items, total,
      // The card sits beside the guide line, flipping to its left near the right edge.
      left: c.xs[i] + TIP_W + 14 > this.width() ? Math.max(c.xs[i] - TIP_W - 10, 0) : c.xs[i] + 10,
    };
  });

  readonly insight = computed(() => {
    const { cols, counts } = this.grid();
    if (!cols.length) return null;
    const perCol = cols.map(c => [...counts.values()].reduce((sum, m) => sum + (m.get(c.key) ?? 0), 0));
    const max = Math.max(...perCol);
    return max > 0 ? { hour: cols[perCol.indexOf(max)].long, visits: max } : null;
  });

  readonly summary = computed(() => 'Today\'s visits by status: ' + this.series().filter(s => s.total).map(s => `${s.label} ${s.total}`).join(', '));

  toggle(key: string): void {
    this.hidden.update(set => {
      const next = new Set(set);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }

  setHover(i: number | null): void {
    this.hover.set(i);
  }
}

function statusKey(status: string | null | undefined): string {
  return (status ?? 'unknown').toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** 9 -> 9a, 13 -> 1p */
function hourLabel(h: number): string {
  return `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`;
}

/** 9 -> 9 AM, 13 -> 1 PM */
function longHour(h: number): string {
  return `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
}
