import { Component, computed, effect, ElementRef, signal, viewChild, ViewEncapsulation } from '@angular/core';
import { FinanceData } from '../../../../shared/models/dashboard.model';
import { DashCard } from '../dash-card/dash-card';
import { DashWidget } from '../dash-widget';
import { axisLabel, niceScale } from '../dash-chart.util';

type PartKey = 'treatments' | 'consultations';

/** Bottom to top of each bar. */
const PARTS: { key: PartKey; label: string; color: string }[] = [
  { key: 'treatments', label: 'Treatments', color: '#f6b73c' },
  { key: 'consultations', label: 'Consultations', color: '#8b6cf6' },
];

/** Chart canvas: it fills the space the card gives it (1 unit = 1 px, so text keeps its size). */
const DEFAULT_W = 440;
const MIN_W = 260;
const DEFAULT_H = 250;
const MIN_H = 220;
const PAD = { l: 44, r: 22, t: 16, b: 34 };
const BAR_MAX = 11;
const TIP_W = 170;

/**
 * Sales growth: what the clinic collected in the picked range as one thin bar per day (or per month for long ranges), split into treatment
 * payments (bottom) and consultation fees (top). The legend chips switch a part on and off; hovering a month opens a card
 * with its figures. Reads the same figures as the revenue widget. Manager roles only.
 */
@Component({
  selector: 'app-sales-growth-widget',
  standalone: true,
  imports: [DashCard],
  templateUrl: './sales-growth-widget.html',
  styleUrl: './sales-growth-widget.scss',
  // Rules are scoped under .dash-page like the page sheet, so they are not encapsulated either.
  encapsulation: ViewEncapsulation.None,
})
export class SalesGrowthWidget extends DashWidget<FinanceData> {
  protected readonly key = 'finance' as const;

  readonly height = signal(DEFAULT_H);
  readonly baseline = computed(() => this.height() - PAD.b);
  readonly plotLeft = PAD.l;
  readonly plotTop = PAD.t;
  readonly parts = PARTS;

  readonly hidden = signal(new Set<PartKey>());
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
      const observer = new ResizeObserver(([entry]) => {
        this.width.set(Math.max(MIN_W, Math.round(entry.contentRect.width)));
        this.height.set(Math.max(MIN_H, Math.round(entry.contentRect.height)));
      });
      observer.observe(el);
      onCleanup(() => observer.disconnect());
    });
  }

  private readonly trend = computed(() => this.data()?.trend ?? []);

  readonly hasData = computed(() => this.trend().some(t => t.treatments > 0 || t.consultations > 0));

  readonly chart = computed(() => {
    const trend = this.trend();
    const shown = PARTS.filter(p => !this.hidden().has(p.key));
    const totals = trend.map(t => shown.reduce((sum, p) => sum + t[p.key], 0));
    const { top, ticks } = niceScale(Math.max(0, ...totals));
    const iw = this.width() - PAD.l - PAD.r;
    const ih = this.height() - PAD.t - PAD.b;
    const n = trend.length;
    const step = iw / Math.max(n, 1);
    const barW = Math.max(3, Math.min(BAR_MAX, step * 0.55));
    const yOf = (v: number) => PAD.t + ih - (v / top) * ih;

    const bars = trend.map((t, i) => {
      const x = PAD.l + step * (i + 0.5);
      let acc = 0;
      const segs: { key: PartKey; color: string; y: number; h: number; round: boolean }[] = [];
      for (const p of shown) {
        const v = t[p.key];
        if (v <= 0) continue;
        segs.push({ key: p.key, color: p.color, y: yOf(acc + v), h: yOf(acc) - yOf(acc + v), round: false });
        acc += v;
      }
      if (segs.length) segs[segs.length - 1].round = true;
      return { x: x - barW / 2, w: barW, cx: x, label: t.label, total: totals[i], segs };
    });

    return { bars, step, ih, grid: ticks.map(v => ({ v, y: yOf(v), label: axisLabel(v) })) };
  });

  /** The card for the month under the pointer. */
  readonly tip = computed(() => {
    const i = this.hover();
    const row = i === null ? null : this.trend()[i];
    const bar = i === null ? null : this.chart().bars[i];
    if (i === null || !row || !bar) return null;
    const w = this.width();
    return {
      i, month: row.label, total: row.treatments + row.consultations,
      items: PARTS.map(p => ({ label: p.label, color: p.color, value: row[p.key], hidden: this.hidden().has(p.key) })),
      left: bar.cx + TIP_W + 16 > w ? Math.max(bar.cx - TIP_W - 12, 0) : bar.cx + 12,
    };
  });

  readonly tipWidth = TIP_W;

  /** The headline figures of the picked range, above the chart. */
  readonly stats = computed(() => {
    const trend = this.trend();
    const treatments = trend.reduce((s, t) => s + t.treatments, 0);
    const consultations = trend.reduce((s, t) => s + t.consultations, 0);
    const best = trend.reduce((b, t) => (t.treatments + t.consultations > b.v ? { v: t.treatments + t.consultations, label: t.label } : b), { v: 0, label: '' });
    return [
      { label: 'Total collected', value: treatments + consultations, color: '#16a34a', note: '' },
      { label: 'Treatments', value: treatments, color: PARTS[0].color, note: '' },
      { label: 'Consultations', value: consultations, color: PARTS[1].color, note: '' },
      { label: 'Best ' + (this.data()?.granularity ?? 'day'), value: best.v, color: '#3b82f6', note: best.label },
    ];
  });

  toggle(key: PartKey): void {
    this.hidden.update(set => {
      const next = new Set(set);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }

  /** Long ranges have many bars: label about 8 of them (always the last one). */
  showTick(i: number, n: number): boolean {
    const every = Math.max(1, Math.ceil(n / 8));
    if (i === n - 1) return true;
    // a regular label too close to the last one would overlap it ("29 Nov" over "30 Nov"): leave it out
    return i % every === 0 && n - 1 - i >= Math.ceil(every * 0.75);
  }

  setHover(i: number | null): void {
    this.hover.set(i);
  }

  /** Top corners only, so a stacked bar reads as one rounded pillar. */
  segPath(x: number, y: number, h: number, w: number, round: boolean): string {
    const r = round ? Math.min(w / 2, h) : 0;
    return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
  }
}
