import { Component, computed, signal, ViewEncapsulation } from '@angular/core';
import { UnitsData } from '../../../../shared/models/dashboard.model';
import { DashCard } from '../dash-card/dash-card';
import { DashWidget } from '../dash-widget';

/** Soft pill colours, in order: blue, cyan, green, orange, red, indigo. */
const COLORS = ['#2563eb', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#6366f1'];

/** Branches and franchises ranked by collections: the photo (or a shop icon), the name and a coloured pill with the amount. */
@Component({
  selector: 'app-branch-list',
  standalone: true,
  imports: [DashCard],
  templateUrl: './branch-list.html',
  styleUrl: './branch-list.scss',
  encapsulation: ViewEncapsulation.None,
})
export class BranchList extends DashWidget<UnitsData> {
  protected readonly key = 'units' as const;
  readonly broken = signal(new Set<string>());

  readonly rows = computed(() =>
    [...(this.data()?.units ?? [])]
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 7)
      .map((u, i) => ({ ...u, color: COLORS[i % COLORS.length], sub: u.leads + ' leads · ' + u.appointments + ' visits' })),
  );

  photoFailed(key: string): void {
    this.broken.update(s => new Set(s).add(key));
  }
}
