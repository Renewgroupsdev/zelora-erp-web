import { CommonModule } from '@angular/common';
import { Component, input, signal } from '@angular/core';
import { SmHistoryWeek } from './social-media.models';
import { smDate } from './sm-format';

/** Previous weeks: post counts by outcome and how much of the plan was completed. */
@Component({
  selector: 'app-social-media-plan-history',
  standalone: true,
  imports: [CommonModule],
  styleUrl: './social-media.scss',
  styles: [`
    .week { border-top: 1px solid var(--card-border); }
    .week-head { width: 100%; display: flex; align-items: center; gap: 12px; padding: 12px 0; background: none; border: 0; font: inherit; color: var(--text-dark); cursor: pointer; text-align: left; }
    .week-head strong { flex: 1; font-size: 13.5px; }
    .week-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 8px; padding-bottom: 12px; }
    .week-stats div { border: 1px solid var(--card-border); border-radius: 10px; padding: 8px 10px; font-size: 12px; color: var(--text-muted); }
    .week-stats b { display: block; font-size: 18px; color: var(--text-dark); }
  `],
  template: `
    <section class="wa-card sm-card" aria-labelledby="sm-ph-title">
      <div class="sm-card-head"><div><h3 id="sm-ph-title">Plan history</h3><p>See details from previous plans.</p></div></div>
      @if (loading()) { <div class="wa-skeleton" style="height: 120px"></div> }
      @else if (!weeks().length) { <p class="wa-muted">No earlier weeks yet.</p> }
      @for (w of weeks(); track w.week_start) {
        <div class="week">
          <button type="button" class="week-head" (click)="toggle(w.week_start)" [attr.aria-expanded]="open() === w.week_start">
            <strong>{{ fmt(w.week_start) }} – {{ fmt(w.week_end) }}</strong>
            <span class="wa-muted" style="font-size: 12.5px">{{ w.completed_tasks }} of {{ w.total_tasks }} tasks</span>
            <span class="sm-progress" style="width: 90px" [class.ok]="w.completion_percent >= 70"><span [style.width.%]="w.completion_percent"></span></span>
            <i class="bi" [class.bi-chevron-down]="open() !== w.week_start" [class.bi-chevron-up]="open() === w.week_start"></i>
          </button>
          @if (open() === w.week_start) {
            <div class="week-stats">
              <div><b>{{ w.total }}</b>Total posts</div>
              <div><b style="color: #1e9e6a">{{ w.published }}</b>Published</div>
              <div><b style="color: #c0392b">{{ w.failed }}</b>Failed</div>
              <div><b>{{ w.pending }}</b>Pending</div>
              <div><b>{{ w.cancelled }}</b>Cancelled</div>
              <div><b>{{ w.completion_percent }}%</b>Plan completed</div>
            </div>
            <div class="week-stats">
              @for (t of w.tasks; track t.key) {
                <div [style.border-color]="t.completed ? '#1e9e6a' : null"><b>{{ t.done }}/{{ t.target }}</b>{{ t.title }}</div>
              }
            </div>
          }
        </div>
      }
    </section>
  `,
})
export class SocialMediaPlanHistory {
  readonly weeks = input<SmHistoryWeek[]>([]);
  readonly loading = input(false);
  readonly timezone = input('Asia/Kolkata');
  readonly open = signal<string | null>(null);

  toggle(week: string): void { this.open.set(this.open() === week ? null : week); }
  fmt(d: string): string { return smDate(d + 'T00:00:00', this.timezone(), { weekday: 'short', day: 'numeric', month: 'short' }); }
}
