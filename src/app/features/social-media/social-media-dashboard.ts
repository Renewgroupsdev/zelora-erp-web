import { CommonModule } from '@angular/common';
import { Component, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { SocialMediaAchievements } from './social-media-achievements';
import { SocialMediaContextService } from './social-media-context.service';
import { SocialMediaPlanHistory } from './social-media-plan-history';
import { SocialMediaWeeklyPlan } from './social-media-weekly-plan';
import { SM_PLATFORM_ICON, SM_STATUS_LABEL, SM_STATUS_TONE, SmAchievement, SmHistoryWeek, SmPost, SmWeeklyPlan, smError } from './social-media.models';
import { SocialMediaService } from './social-media.service';
import { smDate, smTime } from './sm-format';

/** Planner home: weekly plan, upcoming posts, plan history and achievements for the account chosen in the header. */
@Component({
  selector: 'app-social-media-dashboard',
  standalone: true,
  imports: [CommonModule, RouterLink, SocialMediaWeeklyPlan, SocialMediaPlanHistory, SocialMediaAchievements],
  styleUrl: './social-media.scss',
  template: `
    @if (error()) { <div class="wa-alert red" role="alert"><i class="bi bi-exclamation-triangle"></i><span>{{ error() }}</span></div> }
    @if (missing().length) {
      <div class="wa-alert" role="status"><i class="bi bi-shield-exclamation"></i>
        <span>Meta has not granted {{ missing().join(', ') }} to {{ ctx.account()?.page_name ?? 'a connected Page' }}. Publishing will fail until the Page is reconnected with these permissions (see Meta Lead Ads).</span></div>
    }
    <div class="sm-grid">
      <div class="sm-page">
        <app-social-media-weekly-plan [plan]="plan()" [loading]="loading()" [canCreate]="canCreate" />
        <app-social-media-plan-history [weeks]="history()" [loading]="loading()" [timezone]="ctx.timezone()" />
      </div>
      <div class="sm-page">
        <section class="wa-card sm-card" aria-labelledby="sm-up-title">
          <div class="sm-card-head"><div><h3 id="sm-up-title">Upcoming posts</h3><p>Next scheduled posts.</p></div><a class="wa-btn" routerLink="../calendar">Calendar</a></div>
          @if (loading()) { <div class="wa-skeleton" style="height: 120px"></div> }
          @else if (!upcoming().length) { <p class="wa-muted" style="font-size: 13px">Nothing scheduled. @if (canCreate) { <a routerLink="../create">Create a post</a> } </p> }
          @for (p of upcoming(); track p.id) {
            <a class="sm-task" [routerLink]="['../post', p.id]" style="text-decoration: none">
              <span class="sm-thumb">@if (p.thumbnail_url) { <img [src]="p.thumbnail_url" alt=""> } @else { <i class="bi bi-file-text"></i> }</span>
              <div class="sm-task-body">
                <strong class="sm-caption">{{ p.caption || p.post_title || '(no caption)' }}</strong>
                <small>@for (r of p.platforms; track r.id) { <i class="bi" [class]="icons[r.platform]"></i>&nbsp; } {{ when(p.scheduled_at) }}</small>
              </div>
              <span class="wa-pill" [class]="tones[p.status]">{{ labels[p.status] }}</span>
            </a>
          }
        </section>
        <app-social-media-achievements [achievements]="achievements()" [loading]="loading()" />
      </div>
    </div>
  `,
})
export class SocialMediaDashboard {
  readonly ctx = inject(SocialMediaContextService);
  private readonly api = inject(SocialMediaService);
  readonly canCreate = inject(AuthService).hasActionAccess('manage-social-media-posts');
  readonly icons = SM_PLATFORM_ICON;
  readonly labels = SM_STATUS_LABEL;
  readonly tones = SM_STATUS_TONE;

  readonly plan = signal<SmWeeklyPlan | null>(null);
  readonly history = signal<SmHistoryWeek[]>([]);
  readonly achievements = signal<SmAchievement[]>([]);
  readonly upcoming = signal<SmPost[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly missing = signal<string[]>([]);

  constructor() {
    effect(() => {
      const id = this.ctx.connectionId();
      const account = this.ctx.account();
      this.missing.set(account ? [...new Set([...account.missing_permissions.facebook, ...account.missing_permissions.instagram])] : []);
      untracked(() => this.load(id));
    });
  }

  load(id: number | null): void {
    this.loading.set(true);
    forkJoin({
      plan: this.api.weeklyPlan(id),
      history: this.api.planHistory(id),
      achievements: this.api.achievements(id),
      upcoming: this.api.list({ group: 'scheduled', connection_id: id, per_page: 5 }),
    }).subscribe({
      next: r => {
        this.plan.set(r.plan); this.history.set(r.history); this.achievements.set(r.achievements); this.upcoming.set(r.upcoming.data);
        this.error.set(null); this.loading.set(false);
      },
      error: err => { this.error.set(smError(err)); this.loading.set(false); },
    });
  }

  when(iso: string | null): string { return iso ? `${smDate(iso, this.ctx.timezone(), { weekday: 'short', day: 'numeric', month: 'short' })}, ${smTime(iso, this.ctx.timezone())}` : 'Publishing now'; }
}
