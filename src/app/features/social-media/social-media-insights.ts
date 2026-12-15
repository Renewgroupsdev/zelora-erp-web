import { CommonModule } from '@angular/common';
import { Component, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ToastService } from '../../shared/common-services/toast.service';
import { SocialMediaContextService } from './social-media-context.service';
import { SM_PLATFORM_ICON, SM_TYPE_LABEL, SmInsightRow, SmPagination, SmPlatform, smError } from './social-media.models';
import { SocialMediaService } from './social-media.service';
import { smDate, smTime } from './sm-format';

/** Metric columns shown when Meta returned them; a missing value is shown as "—", never as 0. */
const COLUMNS: [string, string][] = [
  ['reach', 'Reach'], ['impressions', 'Impressions'], ['views', 'Views'], ['likes', 'Likes'], ['comments', 'Comments'],
  ['shares', 'Shares'], ['saves', 'Saves'], ['video_views', 'Video views'], ['engagement', 'Engagement'],
];

/** Post insights: published posts with the metrics last read from Meta, refreshable per post. */
@Component({
  selector: 'app-social-media-insights',
  standalone: true,
  imports: [CommonModule, RouterLink],
  styleUrl: './social-media.scss',
  template: `
    <section class="wa-card">
      <div class="sm-card" style="padding-bottom: 0">
        <div class="sm-card-head">
          <div><h3><i class="bi bi-bar-chart-line"></i> Post insights</h3><p>Metrics as Meta reports them. A metric Meta does not provide for a post shows "—".</p></div>
          <div class="sm-seg" role="group" aria-label="Platform">
            <button type="button" [class.on]="!platform()" (click)="setPlatform(null)">All</button>
            <button type="button" [class.on]="platform() === 'facebook'" (click)="setPlatform('facebook')"><i class="bi bi-facebook"></i></button>
            <button type="button" [class.on]="platform() === 'instagram'" (click)="setPlatform('instagram')"><i class="bi bi-instagram"></i></button>
          </div>
        </div>
      </div>
      @if (loading()) { <div class="wa-skeleton" style="height: 260px; margin: 12px"></div> }
      @else if (error()) { <div class="wa-alert red" style="margin: 12px"><i class="bi bi-exclamation-triangle"></i><span>{{ error() }}</span></div> }
      @else if (!rows().length) { <div class="wa-empty"><span class="wa-empty-icon"><i class="bi bi-bar-chart"></i></span><h3>No published posts yet</h3><p>Insights appear here once posts are published.</p></div> }
      @else {
        <div class="sm-table-wrap"><table class="sm-table">
          <thead><tr><th>Post</th><th>Published</th>@for (c of columns; track c[0]) { <th>{{ c[1] }}</th> }<th>Read</th><th></th></tr></thead>
          <tbody>
            @for (r of rows(); track r.id) {
              <tr>
                <td><a class="sm-row" [routerLink]="['../post', r.post_id]" style="text-decoration: none; color: inherit">
                  <span class="sm-platform" [class]="r.platform"><i class="bi" [class]="icons[r.platform]"></i></span>
                  <span class="sm-thumb" style="width: 40px; height: 40px">@if (r.thumbnail_url) { <img [src]="r.thumbnail_url" alt=""> } @else { <i class="bi bi-file-text"></i> }</span>
                  <span><span class="sm-caption" style="max-width: 240px">{{ r.caption || '(no caption)' }}</span><small class="wa-muted">{{ typeLabel[r.post_type] }} · {{ r.account_name }}</small></span>
                </a></td>
                <td><small>{{ when(r.published_at) }}</small></td>
                @for (c of columns; track c[0]) { <td style="font-variant-numeric: tabular-nums">{{ value(r, c[0]) }}</td> }
                <td><small class="wa-muted">{{ r.insights?.retrieved_at ? when(r.insights!.retrieved_at) : 'Never' }}</small></td>
                <td><button type="button" class="sm-icon-btn" [disabled]="refreshing() === r.post_id" (click)="refresh(r)" title="Read from Meta" aria-label="Refresh insights"><i class="bi bi-arrow-repeat"></i></button></td>
              </tr>
            }
          </tbody>
        </table></div>
        @if (pagination(); as pg) {
          <div class="sm-pager"><span>{{ pg.total }} published post(s)</span>
            <div class="wa-actions"><button type="button" class="wa-btn" [disabled]="pg.page <= 1" (click)="page.set(pg.page - 1)">Previous</button>
              <button type="button" class="wa-btn" [disabled]="pg.page >= pg.last_page" (click)="page.set(pg.page + 1)">Next</button></div></div>
        }
      }
    </section>
  `,
})
export class SocialMediaInsights {
  readonly ctx = inject(SocialMediaContextService);
  private readonly api = inject(SocialMediaService);
  private readonly toast = inject(ToastService);
  readonly icons = SM_PLATFORM_ICON;
  readonly typeLabel = SM_TYPE_LABEL;
  readonly columns = COLUMNS;
  readonly platform = signal<SmPlatform | null>(null);
  readonly page = signal(1);
  readonly rows = signal<SmInsightRow[]>([]);
  readonly pagination = signal<SmPagination | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly refreshing = signal<number | null>(null);

  constructor() {
    effect(() => {
      const params = { connection_id: this.ctx.connectionId(), platform: this.platform(), page: this.page() };
      untracked(() => this.load(params));
    });
  }

  load(params: { connection_id: number | null; platform: SmPlatform | null; page: number }): void {
    this.loading.set(true);
    this.api.insights(params).subscribe({
      next: r => { this.rows.set(r.data); this.pagination.set(r.pagination); this.error.set(null); this.loading.set(false); },
      error: err => { this.error.set(smError(err)); this.loading.set(false); },
    });
  }

  setPlatform(p: SmPlatform | null): void { this.platform.set(p); this.page.set(1); }

  refresh(r: SmInsightRow): void {
    this.refreshing.set(r.post_id);
    this.api.refreshInsights(r.post_id).subscribe({
      next: () => { this.refreshing.set(null); this.toast.success('Insights refreshed'); this.load({ connection_id: this.ctx.connectionId(), platform: this.platform(), page: this.page() }); },
      error: err => { this.refreshing.set(null); this.toast.error('Could not read insights', smError(err)); },
    });
  }

  value(r: SmInsightRow, key: string): string {
    const v = r.insights?.metrics?.[key];
    return typeof v === 'number' ? v.toLocaleString('en-IN') : '—';
  }

  when(iso: string | null): string { return iso ? `${smDate(iso, this.ctx.timezone(), { day: 'numeric', month: 'short' })}, ${smTime(iso, this.ctx.timezone())}` : ''; }
}
