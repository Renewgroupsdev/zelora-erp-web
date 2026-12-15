import { Component, OnInit, inject, signal } from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { ToastService } from '../../shared/common-services/toast.service';
import { SocialMediaContextService } from './social-media-context.service';
import { smError } from './social-media.models';
import { SocialMediaService } from './social-media.service';

/**
 * Meta Connections -> Social Media Planner shell: the Page / Instagram account switcher and the planner's own left
 * navigation (Meta Business Suite style), then the page. Connecting Pages stays on Meta Lead Ads.
 */
@Component({
  selector: 'app-social-media-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatMenuModule],
  styleUrl: './social-media.scss',
  styles: [`
    .sm-shell { display: grid; grid-template-columns: 210px minmax(0, 1fr); gap: 16px; align-items: start; }
    .sm-nav { position: sticky; top: 12px; padding: 10px; display: flex; flex-direction: column; gap: 2px; }
    .sm-nav a { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-radius: 10px; color: var(--text-dark); text-decoration: none; font-size: 13.5px; font-weight: 600; white-space: nowrap; }
    .sm-nav a:hover { background: var(--wa-tint); }
    .sm-nav a.on { background: var(--text-dark); color: var(--app-surface-solid, #fff); }
    .sm-nav small { padding: 12px 12px 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--text-muted); font-weight: 700; }
    .sm-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
    .sm-top h2 { margin: 0; font-size: 20px; font-weight: 800; color: var(--text-dark); display: flex; align-items: center; gap: 10px; }
    .sm-switch { display: inline-flex; align-items: center; gap: 10px; padding: 6px 12px 6px 6px; border-radius: 999px; border: 1px solid var(--card-border); background: var(--app-surface-solid, #fff); cursor: pointer; font: inherit; color: var(--text-dark); }
    .sm-switch img, .sm-switch .sm-avatar { width: 28px; height: 28px; }
    .sm-opt { display: flex; align-items: center; gap: 10px; }
    .sm-opt small { display: block; color: var(--text-muted); font-size: 11.5px; }
    @media (max-width: 900px) {
      .sm-shell { grid-template-columns: minmax(0, 1fr); }
      .sm-nav { position: static; flex-direction: row; overflow-x: auto; }
      .sm-nav small { display: none; }
    }
  `],
  template: `
    <div class="sm-top">
      <h2><span class="wa-heading-icon"><i class="bi bi-calendar2-week" aria-hidden="true"></i></span> Social Media Planner</h2>
      <div class="wa-actions">
        @if (ctx.accounts().length) {
          <button type="button" class="sm-switch" [matMenuTriggerFor]="accountMenu" [attr.aria-label]="'Account: ' + (ctx.account()?.page_name ?? 'All accounts')">
            @if (ctx.account()?.page_picture_url) { <img class="sm-avatar" [src]="ctx.account()!.page_picture_url" alt=""> }
            @else { <span class="sm-avatar"><i class="bi bi-collection" aria-hidden="true"></i></span> }
            <span>{{ ctx.account()?.page_name ?? 'All accounts' }}</span>
            <i class="bi bi-chevron-down" aria-hidden="true"></i>
          </button>
          <mat-menu #accountMenu="matMenu" xPosition="before">
            <button mat-menu-item type="button" (click)="ctx.select(null)">
              <span class="sm-opt"><span class="sm-avatar"><i class="bi bi-collection"></i></span><span><strong>All accounts</strong><small>{{ ctx.accounts().length }} Page(s)</small></span></span>
            </button>
            @for (a of ctx.accounts(); track a.id) {
              <button mat-menu-item type="button" (click)="ctx.select(a.id)">
                <span class="sm-opt">
                  @if (a.page_picture_url) { <img class="sm-avatar" [src]="a.page_picture_url" alt=""> } @else { <span class="sm-avatar">{{ a.page_name.charAt(0) }}</span> }
                  <span>
                    <strong>{{ a.page_name }}</strong>
                    <small>
                      <i class="bi bi-facebook sm-fb"></i>
                      @if (a.instagram) { &nbsp;<i class="bi bi-instagram"></i> &#64;{{ a.instagram.username }} } @else { &nbsp;No Instagram linked }
                      @if (a.status !== 'connected') { · Disconnected }
                    </small>
                  </span>
                </span>
              </button>
            }
          </mat-menu>
        }
        @if (canManage) {
          <button type="button" class="wa-btn" (click)="refresh()" [disabled]="refreshing()">
            <i class="bi bi-arrow-repeat" [class.spin]="refreshing()" aria-hidden="true"></i> Refresh accounts
          </button>
          <a class="wa-btn primary" routerLink="create"><i class="bi bi-plus-lg" aria-hidden="true"></i> Create post</a>
        }
      </div>
    </div>

    @if (!ctx.loading() && !ctx.accounts().length && !ctx.error()) {
      <div class="wa-alert info" role="status"><i class="bi bi-info-circle"></i>
        <span>No Facebook Page is connected yet. Connect one under <a routerLink="/app/whatsapp/meta-lead-ads">Meta Lead Ads</a>; its linked Instagram account is found automatically.</span></div>
    }
    @if (ctx.error()) { <div class="wa-alert red" role="alert"><i class="bi bi-exclamation-triangle"></i><span>{{ ctx.error() }}</span></div> }

    <div class="sm-shell">
      <nav class="wa-card sm-nav" aria-label="Social Media Planner">
        <small>Planner</small>
        <a routerLink="planner" routerLinkActive="on"><i class="bi bi-list-check"></i> Weekly plan</a>
        <a routerLink="calendar" routerLinkActive="on"><i class="bi bi-calendar3"></i> Content calendar</a>
        @if (canManage) { <a routerLink="create" routerLinkActive="on"><i class="bi bi-pencil-square"></i> Create post</a> }
        <small>Posts</small>
        <a routerLink="scheduled" routerLinkActive="on"><i class="bi bi-clock"></i> Scheduled</a>
        <a routerLink="published" routerLinkActive="on"><i class="bi bi-check2-circle"></i> Published</a>
        <a routerLink="drafts" routerLinkActive="on"><i class="bi bi-file-earmark"></i> Drafts</a>
        <a routerLink="failed" routerLinkActive="on"><i class="bi bi-exclamation-octagon"></i> Failed</a>
        <small>Results</small>
        <a routerLink="insights" routerLinkActive="on"><i class="bi bi-bar-chart-line"></i> Post insights</a>
        <a routerLink="/app/whatsapp/meta-lead-ads"><i class="bi bi-plug"></i> Connected accounts</a>
      </nav>
      <main class="sm-page"><router-outlet /></main>
    </div>
  `,
})
export class SocialMediaShell implements OnInit {
  readonly ctx = inject(SocialMediaContextService);
  private readonly api = inject(SocialMediaService);
  private readonly toast = inject(ToastService);
  readonly canManage = inject(AuthService).hasActionAccess('manage-social-media-posts');
  readonly refreshing = signal(false);

  ngOnInit(): void { this.ctx.load(); }

  refresh(): void {
    this.refreshing.set(true);
    this.api.refreshAccounts().subscribe({
      next: r => {
        this.refreshing.set(false);
        this.ctx.setAccounts(r.data.accounts);
        r.data.warnings.length ? this.toast.warning('Accounts refreshed with warnings', r.data.warnings.join(' ')) : this.toast.success('Accounts refreshed');
      },
      error: err => { this.refreshing.set(false); this.toast.error('Could not refresh the accounts', smError(err)); },
    });
  }
}
