import { CommonModule } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { SmAchievement } from './social-media.models';

/** Badges earned from published posts, and the ones still to earn with their progress. */
@Component({
  selector: 'app-social-media-achievements',
  standalone: true,
  imports: [CommonModule],
  styleUrl: './social-media.scss',
  template: `
    <section class="wa-card sm-card" aria-labelledby="sm-ach-title">
      <div class="sm-card-head"><div><h3 id="sm-ach-title">Earned achievements</h3></div></div>
      @if (loading()) { <div class="wa-skeleton" style="height: 100px"></div> }
      @else {
        <div class="sm-row" style="flex-wrap: wrap; margin-bottom: 14px">
          @for (a of earned(); track a.key) { <span class="sm-badge-earned on" [title]="a.title"><i class="bi bi-trophy-fill"></i></span> }
          @if (!earned().length) { <span class="wa-muted" style="font-size: 12.5px">No achievement yet. Publish posts to earn the first one.</span> }
        </div>
        <strong style="font-size: 13px">Achievements to earn</strong>
        @for (a of pending(); track a.key) {
          <div class="sm-task">
            <span class="sm-badge-earned" style="width: 40px; height: 40px; font-size: 18px"><i class="bi" [class]="a.platform === 'instagram' ? 'bi-instagram' : a.platform === 'facebook' ? 'bi-facebook' : 'bi-stars'"></i></span>
            <div class="sm-task-body"><strong>{{ a.title }}</strong><small>Publish {{ a.target }} {{ a.platform ? (a.platform === 'instagram' ? 'Instagram' : 'Facebook') + ' ' : '' }}posts</small></div>
            <div class="sm-task-count">{{ a.count }}/{{ a.target }}<div class="sm-progress"><span [style.width.%]="a.percent"></span></div></div>
          </div>
        }
      }
    </section>
  `,
})
export class SocialMediaAchievements {
  readonly achievements = input<SmAchievement[]>([]);
  readonly loading = input(false);
  readonly earned = computed(() => this.achievements().filter(a => a.earned));
  readonly pending = computed(() => this.achievements().filter(a => !a.earned));
}
