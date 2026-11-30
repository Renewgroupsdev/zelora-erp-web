import { Component, computed, ViewEncapsulation } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApprovalsData } from '../../../../shared/models/dashboard.model';
import { DashCard } from '../dash-card/dash-card';
import { DashWidget } from '../dash-widget';

const QUEUES: { key: keyof ApprovalsData; label: string; icon: string; color: string }[] = [
  { key: 'leave', label: 'Leave requests', icon: 'bi-calendar2-x-fill', color: '#2563eb' },
  { key: 'permission', label: 'Permissions', icon: 'bi-clock-history', color: '#0ea5a4' },
  { key: 'discount', label: 'Discount requests', icon: 'bi-percent', color: '#7b35e6' },
  { key: 'purchase', label: 'Purchase requests', icon: 'bi-cart-plus-fill', color: '#ee6a17' },
  { key: 'manpower', label: 'Manpower requests', icon: 'bi-person-plus-fill', color: '#d6336c' },
  { key: 'appraisal', label: 'Draft appraisals', icon: 'bi-award-fill', color: '#c08a12' },
];

/** Pending approvals as a compact list: one row per queue that has work, with its count; each row opens that queue. */
@Component({
  selector: 'app-approvals-mini',
  standalone: true,
  imports: [DashCard, RouterLink],
  templateUrl: './approvals-mini.html',
  styleUrl: './approvals-mini.scss',
  encapsulation: ViewEncapsulation.None,
})
export class ApprovalsMini extends DashWidget<ApprovalsData> {
  protected readonly key = 'approvals' as const;

  readonly rows = computed(() => {
    const d = this.data();
    if (!d) return [];
    return QUEUES.map(q => ({ ...q, count: d[q.key]?.count ?? 0, link: d[q.key]?.link ?? null }))
      .filter(q => q.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  });
  readonly total = computed(() => {
    const d = this.data();
    return d ? QUEUES.reduce((s, q) => s + (d[q.key]?.count ?? 0), 0) : 0;
  });
}
