import { Component, computed, ViewEncapsulation } from '@angular/core';
import { UnitsData } from '../../../../shared/models/dashboard.model';
import { DashCard } from '../dash-card/dash-card';
import { DashWidget } from '../dash-widget';

const COLORS = ['#2563eb', '#0ea5a4', '#7b35e6', '#ee6a17', '#d6336c', '#4f46e5'];

/** Branch performance: the top branches and franchises by collections, each as a bar showing its share of the period's total. */
@Component({
  selector: 'app-branch-bars',
  standalone: true,
  imports: [DashCard],
  templateUrl: './branch-bars.html',
  styleUrl: './branch-bars.scss',
  encapsulation: ViewEncapsulation.None,
})
export class BranchBars extends DashWidget<UnitsData> {
  protected readonly key = 'units' as const;

  readonly rows = computed(() => {
    const d = this.data();
    const total = d?.total_revenue ?? 0;
    return [...(d?.units ?? [])]
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6)
      .map((u, i) => ({ key: u.key, name: u.name, type: u.type, revenue: u.revenue, share: total > 0 ? (u.revenue / total) * 100 : 0, color: COLORS[i % COLORS.length] }));
  });

  pct(share: number): string {
    return share.toFixed(1).replace(/\.0$/, '') + '%';
  }
}
