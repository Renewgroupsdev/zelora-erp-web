import { CommonModule } from '@angular/common';
import { Component, computed, input, signal } from '@angular/core';
import { EmployeePerformance } from '../../../../shared/models/hr.model';

/**
 * Task-based performance of one employee for an appraisal cycle: KPI gauge with the suggested rating, the five weighted pillars,
 * the monthly completion trend, work by task type, suggested strengths / improvements and the task list.
 * Used by the New Appraisal form and by the review dialog (admin approval / HR release).
 */
@Component({
  selector: 'app-performance-scorecard',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './performance-scorecard.html',
  styleUrl: './performance-scorecard.scss',
})
export class PerformanceScorecard {
  readonly perf = input.required<EmployeePerformance>();
  /** Compact: no task list toggle open by default, fewer sections (the form). */
  readonly compact = input(false);

  readonly showTasks = signal(false);

  /** Stroke offset of the KPI ring (r = 34). */
  readonly ring = computed(() => {
    const c = 2 * Math.PI * 34;
    return { c, offset: c * (1 - (this.perf().kpi ?? 0) / 100) };
  });

  readonly maxMonth = computed(() => Math.max(1, ...(this.perf().monthly ?? []).map(m => m.total)));

  tone(score: number | null | undefined): string {
    if (score === null || score === undefined) return 'none';
    return score >= 75 ? 'good' : score >= 60 ? 'mid' : 'low';
  }

  trendLabel(): string {
    return { improving: 'Improving through the year', steady: 'Steady through the year', declining: 'Slowing down through the year' }[this.perf().trend ?? 'steady'];
  }
}
