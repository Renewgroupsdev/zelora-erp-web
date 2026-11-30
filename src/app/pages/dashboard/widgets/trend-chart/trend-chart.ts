import { Component, computed, signal, ViewEncapsulation } from '@angular/core';
import { FinanceData } from '../../../../shared/models/dashboard.model';
import { DashCard } from '../dash-card/dash-card';
import { DashWidget } from '../dash-widget';
import { axisLabel, niceScale, pointLabel, smoothPath } from '../dash-chart.util';

const W = 760;
const H = 300;
const PAD = { l: 52, r: 22, t: 16, b: 34 };

const SERIES = [
  { key: 'income' as const, label: 'Income', color: '#2563eb' },
  { key: 'expense' as const, label: 'Expense', color: '#f59e0b' },
];

/** The main chart of the executive page: income against expense for the last 6 months as two smooth lines, with a hover read-out. */
@Component({
  selector: 'app-trend-chart',
  standalone: true,
  imports: [DashCard],
  templateUrl: './trend-chart.html',
  styleUrl: './trend-chart.scss',
  encapsulation: ViewEncapsulation.None,
})
export class TrendChart extends DashWidget<FinanceData> {
  protected readonly key = 'finance' as const;

  readonly w = W;
  readonly h = H;
  readonly pad = PAD;
  readonly series = SERIES;
  readonly hover = signal<number | null>(null);

  readonly hasData = computed(() => (this.data()?.trend ?? []).some(t => t.income > 0 || t.expense > 0));

  readonly chart = computed(() => {
    const trend = this.data()?.trend ?? [];
    const { top, ticks } = niceScale(Math.max(0, ...trend.flatMap(t => [t.income, t.expense])));
    const iw = W - PAD.l - PAD.r;
    const ih = H - PAD.t - PAD.b;
    const n = trend.length;
    const x = (i: number) => (n === 1 ? PAD.l + iw / 2 : PAD.l + (iw * i) / (n - 1));
    const y = (v: number) => PAD.t + ih - (Math.max(0, v) / top) * ih;
    const lines = SERIES.map(s => {
      const pts = trend.map((t, i) => ({ x: x(i), y: y(t[s.key]) }));
      return { ...s, d: smoothPath(pts), pts };
    });
    return {
      lines,
      grid: ticks.map(v => ({ y: y(v), label: axisLabel(v) })),
      cols: trend.map((t, i) => ({ i, x: x(i), label: t.label, income: pointLabel(t.income), expense: pointLabel(t.expense), w: n > 1 ? iw / (n - 1) : iw })),
      base: H - PAD.b,
    };
  });

  /** Tooltip box for the hovered month, kept inside the chart. */
  readonly tip = computed(() => {
    const i = this.hover();
    const c = this.chart().cols[i ?? -1];
    if (!c) return null;
    const bw = 124;
    return { ...c, bx: Math.min(Math.max(c.x - bw / 2, 4), W - bw - 4), bw };
  });
}
