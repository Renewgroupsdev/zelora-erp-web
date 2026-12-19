import { CommonModule } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SM_PLATFORM_ICON, SmWeeklyPlan } from './social-media.models';
import { smDate, smTime } from './sm-format';

/** Weekly plan card: progress toward the goal and each task counted from posts Meta confirmed as published. */
@Component({
  selector: 'app-social-media-weekly-plan',
  standalone: true,
  imports: [CommonModule, RouterLink],
  styleUrl: './social-media.scss',
  template: `
    <section class="wa-card sm-card" aria-labelledby="sm-wp-title">
      <div class="sm-card-head">
        <div>
          <h3 id="sm-wp-title">Weekly plan @if (plan()) { <span class="wa-pill blue plain">{{ plan()!.days_left }} day(s) left</span> }</h3>
          <p>Set your business up for success by completing recommended tasks.</p>
        </div>
        <i class="bi bi-calendar-check" style="font-size: 34px; color: var(--sm-fb)" aria-hidden="true"></i>
      </div>
      @if (loading()) {
        <div class="wa-skeleton" style="height: 18px; width: 60%"></div><br><div class="wa-skeleton" style="height: 180px"></div>
      } @else if (plan(); as p) {
        <strong style="font-size: 13.5px">Complete at least {{ p.goal }} tasks to finish this plan.</strong>
        <div class="sm-progress" [class.ok]="p.completed_tasks >= p.goal" style="margin: 10px 0 6px" role="progressbar" [attr.aria-valuenow]="p.completed_tasks" [attr.aria-valuemax]="p.total_tasks">
          <span [style.width.%]="percent()"></span>
        </div>
        <div class="sm-row" style="justify-content: space-between; font-size: 12.5px">
          <span><b>{{ p.completed_tasks }} of {{ p.total_tasks }}</b> tasks completed</span>
          <span class="wa-muted">{{ fmtDate(p.week_start) }} – {{ fmtDate(p.week_end) }} · Last updated {{ fmtTime(p.updated_at) }}</span>
        </div>
        <div style="margin-top: 8px">
          @for (t of p.tasks; track t.key) {
            <div class="sm-task">
              <span class="sm-check" [class.on]="t.completed" aria-hidden="true">@if (t.completed) { <i class="bi bi-check-lg"></i> }</span>
              @if (t.platform) { <span class="sm-platform" [class]="t.platform"><i class="bi" [class]="icons[t.platform]"></i></span> }
              @else { <span class="sm-platform" style="background: var(--wa-teal)"><i class="bi bi-bar-chart"></i></span> }
              <div class="sm-task-body">
                <strong>{{ t.title }}</strong>
                <small>{{ describe(t) }}</small>
              </div>
              <div class="sm-task-count">
                {{ t.done }} of {{ t.target }} {{ t.key === 'insights' ? 'completed' : 'published' }}
                <div class="sm-progress" [class.ok]="t.completed"><span [style.width.%]="t.target ? t.done * 100 / t.target : 0"></span></div>
              </div>
              @if (t.completed) {
                <span class="wa-pill green">Completed</span>
                @if (t.latest_post_id) { <a class="wa-btn" [routerLink]="['../post', t.latest_post_id]">View post</a> }
              } @else if (t.key === 'insights') {
                <a class="wa-btn" routerLink="../insights">Visit insights</a>
              } @else if (canCreate()) {
                <a class="wa-btn" routerLink="../create" [queryParams]="{ type: t.create_post_type, platform: t.platform }">Create {{ t.create_post_type === 'story' ? 'story' : 'post' }}</a>
              }
            </div>
          }
        </div>
      }
    </section>
  `,
})
export class SocialMediaWeeklyPlan {
  readonly plan = input<SmWeeklyPlan | null>(null);
  readonly loading = input(false);
  readonly canCreate = input(false);
  readonly icons = SM_PLATFORM_ICON;
  readonly percent = computed(() => { const p = this.plan(); return p && p.total_tasks ? Math.round(p.completed_tasks * 100 / p.total_tasks) : 0; });

  fmtDate(d: string): string { return smDate(d + 'T00:00:00', this.plan()?.timezone, { weekday: 'short', day: 'numeric', month: 'short' }); }
  fmtTime(iso: string): string { return smDate(iso, this.plan()?.timezone, { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + smTime(iso, this.plan()?.timezone); }

  describe(t: SmWeeklyPlan['tasks'][number]): string {
    if (t.key === 'insights') return 'Open a published post and refresh its insights.';
    const where = t.platform === 'instagram' ? 'Instagram' : 'Facebook';
    return `Counts ${t.formats.join(' / ')} posts published on ${where} this week.`;
  }
}
