import { Component, computed, ViewEncapsulation } from '@angular/core';
import { FinanceData } from '../../../../shared/models/dashboard.model';
import { DashCard } from '../dash-card/dash-card';
import { DashWidget } from '../dash-widget';
import { niceScale, pointLabel, smoothPath } from '../dash-chart.util';

/** Chart canvas in SVG units (stretched to the card); the dots and the bubble are HTML placed by percentage so they never distort. */
const W = 300;
const H = 120;
const PAD = { x: 8, t: 16, b: 8 };

/** Revenue overview: this period's collections as one big figure with its change, and the 6-month trend as a smooth area chart. */
@Component({
  selector: 'app-revenue-card',
  standalone: true,
  imports: [DashCard],
  templateUrl: './revenue-card.html',
  styleUrl: './revenue-card.scss',
  encapsulation: ViewEncapsulation.None,
})
export class RevenueCard extends DashWidget<FinanceData> {
  protected readonly key = 'finance' as const;

  readonly w = W;
  readonly h = H;

  readonly hasData = computed(() => (this.data()?.trend ?? []).some(t => t.income > 0));

  readonly chart = computed(() => {
    const trend = this.data()?.trend ?? [];
    const { top, ticks } = niceScale(Math.max(0, ...trend.map(t => t.income)));
    const ih = H - PAD.t - PAD.b;
    const n = trend.length;
    const pts = trend.map((t, i) => {
      const x = n === 1 ? W / 2 : PAD.x + ((W - PAD.x * 2) * i) / (n - 1);
      const y = PAD.t + ih - (Math.max(0, t.income) / top) * ih;
      return { x, y, left: (x / W) * 100, top: (y / H) * 100, label: t.label, value: pointLabel(t.income) };
    });
    const line = smoothPath(pts);
    const area = pts.length ? `${line} L${pts[n - 1].x},${H - PAD.b} L${pts[0].x},${H - PAD.b} Z` : '';
    const last: (typeof pts)[number] | null = n ? pts[n - 1] : null;
    return { pts, line, area, grid: ticks.map(v => PAD.t + ih - (v / top) * ih), last };
  });

  abs(change: number): string {
    return Math.abs(change).toFixed(1).replace(/\.0$/, '');
  }
}
