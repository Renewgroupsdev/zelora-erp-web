import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { SocialMediaContextService } from './social-media-context.service';
import { SocialMediaPostActions } from './social-media-post-actions.service';
import { SocialMediaScheduleDialog, SmScheduleValue } from './social-media-schedule-dialog';
import { SM_PLATFORM_ICON, SM_STATUS_LABEL, SM_STATUS_TONE, SM_TYPE_LABEL, SmGroup, SmPagination, SmPlatform, SmPost, smError } from './social-media.models';
import { SocialMediaService } from './social-media.service';
import { smDate, smTime } from './sm-format';

const TITLES: Record<string, { title: string; hint: string; icon: string; empty: string }> = {
  scheduled: { title: 'Scheduled posts', hint: 'Posts waiting for their time, being published, or waiting to retry.', icon: 'bi-clock', empty: 'Nothing is scheduled.' },
  published: { title: 'Published posts', hint: 'Posts Meta confirmed as published.', icon: 'bi-check2-circle', empty: 'Nothing has been published yet.' },
  drafts: { title: 'Drafts', hint: 'Saved posts that are not scheduled.', icon: 'bi-file-earmark', empty: 'No drafts.' },
  failed: { title: 'Failed posts', hint: 'Posts Meta refused or that could not be confirmed. Fix the cause, then retry.', icon: 'bi-exclamation-octagon', empty: 'No failed posts.' },
};

/**
 * One list screen for Scheduled / Published / Drafts / Failed (the route's `group`): search, platform / type filters,
 * pagination and the actions that apply to each post's state.
 */
@Component({
  selector: 'app-social-media-post-list',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, SocialMediaScheduleDialog],
  styleUrl: './social-media.scss',
  template: `
    <section class="wa-card">
      <div class="sm-card" style="padding-bottom: 0">
        <div class="sm-card-head"><div><h3><i class="bi" [class]="meta().icon"></i> {{ meta().title }}</h3><p>{{ meta().hint }}</p></div>
          @if (group() === 'scheduled' && canPublish) { <button type="button" class="wa-btn" (click)="sync()" [disabled]="syncing()"><i class="bi bi-arrow-repeat"></i> Check with Meta</button> }
        </div>
      </div>
      <div class="sm-toolbar">
        <label class="sm-search"><i class="bi bi-search" aria-hidden="true"></i><input type="search" placeholder="Search caption or title" [ngModel]="search()" (ngModelChange)="onSearch($event)" aria-label="Search posts"></label>
        <div class="sm-seg" role="group" aria-label="Platform">
          <button type="button" [class.on]="!platform()" (click)="setPlatform(null)">All</button>
          <button type="button" [class.on]="platform() === 'facebook'" (click)="setPlatform('facebook')"><i class="bi bi-facebook"></i> Facebook</button>
          <button type="button" [class.on]="platform() === 'instagram'" (click)="setPlatform('instagram')"><i class="bi bi-instagram"></i> Instagram</button>
        </div>
        <select class="wa-input" style="width: auto" [ngModel]="postType()" (ngModelChange)="postType.set($event); page.set(1)" aria-label="Post type">
          <option value="">All types</option>@for (t of types; track t[0]) { <option [value]="t[0]">{{ t[1] }}</option> }
        </select>
      </div>

      @if (loading()) {
        <div style="padding: 12px">@for (i of [1, 2, 3, 4]; track i) { <div class="wa-skeleton" style="height: 56px; margin-bottom: 8px"></div> }</div>
      } @else if (error()) {
        <div class="wa-alert red" style="margin: 12px" role="alert"><i class="bi bi-exclamation-triangle"></i><span>{{ error() }}</span></div>
      } @else if (!posts().length) {
        <div class="wa-empty"><span class="wa-empty-icon"><i class="bi" [class]="meta().icon"></i></span><h3>{{ meta().empty }}</h3>
          @if (canManage) { <a class="wa-btn primary" routerLink="../create"><i class="bi bi-plus-lg"></i> Create post</a> }</div>
      } @else {
        <div class="sm-table-wrap">
          <table class="sm-table">
            <thead><tr><th>Post</th><th>Platform</th><th>Account</th><th>{{ group() === 'published' ? 'Published' : 'Scheduled' }}</th><th>Status</th><th>Created by</th><th>Updated</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
            <tbody>
              @for (p of posts(); track p.id) {
                <tr class="click" (click)="open(p)">
                  <td><div class="sm-row">
                    <span class="sm-thumb">@if (p.thumbnail_url) { <img [src]="p.thumbnail_url" alt=""> } @else { <i class="bi" [class]="p.media.length ? 'bi-play-btn' : 'bi-file-text'"></i> }</span>
                    <div><span class="sm-caption">{{ p.caption || p.post_title || '(no caption)' }}</span><small class="wa-muted">{{ typeLabel[p.post_type] }}</small></div>
                  </div></td>
                  <td>@for (r of p.platforms; track r.id) { <span class="sm-platform" [class]="r.platform" [title]="r.platform + ': ' + statusLabel[r.status]" style="margin-right: 4px"><i class="bi" [class]="icons[r.platform]"></i></span> }</td>
                  <td>{{ p.account?.page_name }}@if (p.account?.instagram_username && hasIg(p)) { <br><small class="wa-muted">&#64;{{ p.account!.instagram_username }}</small> }</td>
                  <td>@if (group() === 'published') { {{ when(p.published_at) }} } @else { {{ when(p.scheduled_at) || '—' }} }</td>
                  <td>
                    <span class="wa-pill" [class]="tone[p.status]">{{ statusLabel[p.status] }}</span>
                    @for (r of p.platforms; track r.id) { @if (r.error_message && (r.status === 'FAILED' || r.status === 'RETRY_PENDING')) { <div class="sm-error" style="max-width: 260px">{{ r.platform === 'instagram' ? 'Instagram' : 'Facebook' }}: {{ r.error_message }}</div> } }
                  </td>
                  <td>{{ p.created_by || '—' }}</td>
                  <td><small>{{ when(p.updated_at) }}</small></td>
                  <td (click)="$event.stopPropagation()">
                    <div class="sm-actions">
                      <button type="button" class="sm-icon-btn" title="View" aria-label="View" (click)="open(p)"><i class="bi bi-eye"></i></button>
                      @if (p.editable && canManage) { <a class="sm-icon-btn" title="Edit" aria-label="Edit" [routerLink]="['../edit', p.id]"><i class="bi bi-pencil"></i></a> }
                      @if (p.editable && canPublish) {
                        <button type="button" class="sm-icon-btn" title="Reschedule" aria-label="Reschedule" (click)="reschedule(p)"><i class="bi bi-calendar-event"></i></button>
                        <button type="button" class="sm-icon-btn" title="Publish now" aria-label="Publish now" (click)="act(actions.publishNow(p))"><i class="bi bi-send"></i></button>
                      }
                      @if (p.status === 'FAILED' && canPublish) { <button type="button" class="sm-icon-btn" title="Retry" aria-label="Retry" (click)="act(actions.retry(p))"><i class="bi bi-arrow-clockwise"></i></button> }
                      @if (cancellable(p) && canPublish) { <button type="button" class="sm-icon-btn" title="Cancel" aria-label="Cancel" (click)="act(actions.cancel(p))"><i class="bi bi-x-circle"></i></button> }
                      @if (canDelete && !busyStatus(p)) { <button type="button" class="sm-icon-btn danger" title="Delete" aria-label="Delete" (click)="remove(p)"><i class="bi bi-trash3"></i></button> }
                    </div>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (pagination(); as pg) {
          <div class="sm-pager">
            <span>{{ pg.total }} post(s) · page {{ pg.page }} of {{ pg.last_page }}</span>
            <div class="wa-actions">
              <button type="button" class="wa-btn" [disabled]="pg.page <= 1" (click)="page.set(pg.page - 1)">Previous</button>
              <button type="button" class="wa-btn" [disabled]="pg.page >= pg.last_page" (click)="page.set(pg.page + 1)">Next</button>
            </div>
          </div>
        }
      }
    </section>
    <app-social-media-schedule-dialog #dlg [busy]="saving()" title="Reschedule post" [defaultTimezone]="ctx.timezone()" (confirmed)="saveSchedule($event)" />
  `,
})
export class SocialMediaPostList {
  readonly ctx = inject(SocialMediaContextService);
  private readonly api = inject(SocialMediaService);
  readonly actions = inject(SocialMediaPostActions);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  readonly canManage = this.auth.hasActionAccess('manage-social-media-posts');
  readonly canPublish = this.auth.hasActionAccess('publish-social-media-posts');
  readonly canDelete = this.auth.hasActionAccess('delete-social-media-posts');
  readonly icons = SM_PLATFORM_ICON;
  readonly statusLabel = SM_STATUS_LABEL;
  readonly tone = SM_STATUS_TONE;
  readonly typeLabel = SM_TYPE_LABEL;
  readonly types = Object.entries(SM_TYPE_LABEL);
  readonly dlg = viewChild.required<SocialMediaScheduleDialog>('dlg');

  readonly group = signal<SmGroup>(this.route.snapshot.data['group'] ?? 'scheduled');
  readonly meta = computed(() => TITLES[this.group()] ?? TITLES['scheduled']);
  readonly search = signal('');
  readonly platform = signal<SmPlatform | null>(null);
  readonly postType = signal('');
  readonly page = signal(1);
  readonly posts = signal<SmPost[]>([]);
  readonly pagination = signal<SmPagination | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);
  readonly syncing = signal(false);
  private target: SmPost | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private poll?: ReturnType<typeof setInterval>;

  constructor() {
    effect(() => {
      const params = { group: this.group(), connection_id: this.ctx.connectionId(), platform: this.platform(), post_type: this.postType(), search: this.search(), page: this.page() };
      untracked(() => this.load(params));
    });
    // posts being published change state on their own: refresh while any is in flight
    this.poll = setInterval(() => { if (this.posts().some(p => this.busyStatus(p))) this.load(this.params(), true); }, 15000);
  }

  ngOnDestroy(): void { clearInterval(this.poll); clearTimeout(this.timer); }

  private params() { return { group: this.group(), connection_id: this.ctx.connectionId(), platform: this.platform(), post_type: this.postType(), search: this.search(), page: this.page() }; }

  load(params: ReturnType<SocialMediaPostList['params']>, quiet = false): void {
    if (!quiet) this.loading.set(true);
    this.api.list({ ...params, per_page: 15 }).subscribe({
      next: r => { this.posts.set(r.data); this.pagination.set(r.pagination); this.error.set(null); this.loading.set(false); },
      error: err => { this.error.set(smError(err)); this.loading.set(false); },
    });
  }

  onSearch(value: string): void { clearTimeout(this.timer); this.timer = setTimeout(() => { this.search.set(value); this.page.set(1); }, 350); }
  setPlatform(p: SmPlatform | null): void { this.platform.set(p); this.page.set(1); }
  open(p: SmPost): void { this.router.navigate(['../post', p.id], { relativeTo: this.route }); }
  hasIg(p: SmPost): boolean { return p.platforms.some(r => r.platform === 'instagram'); }
  busyStatus(p: SmPost): boolean { return p.status === 'PROCESSING' || p.status === 'PUBLISHING'; }
  cancellable(p: SmPost): boolean { return ['DRAFT', 'SCHEDULED', 'RETRY_PENDING', 'FAILED'].includes(p.status) && !p.platforms.some(r => r.status === 'PUBLISHED'); }
  when(iso: string | null): string { return iso ? `${smDate(iso, this.ctx.timezone())}, ${smTime(iso, this.ctx.timezone())}` : ''; }

  act(call: import('rxjs').Observable<SmPost | null>): void { call.subscribe(p => { if (p) this.load(this.params(), true); }); }
  remove(p: SmPost): void { this.actions.remove(p).subscribe(ok => { if (ok) this.load(this.params(), true); }); }

  reschedule(p: SmPost): void { this.target = p; this.dlg().show(p.scheduled_at); }
  saveSchedule(v: SmScheduleValue): void {
    if (!this.target) return;
    this.saving.set(true);
    this.actions.reschedule(this.target, v.date, v.time, v.timezone).subscribe(p => {
      this.saving.set(false);
      if (p) { this.dlg().close(); this.load(this.params(), true); }
    });
  }

  sync(): void {
    this.syncing.set(true);
    this.api.syncScheduled(this.ctx.connectionId()).subscribe({
      next: () => { this.syncing.set(false); this.load(this.params(), true); },
      error: () => this.syncing.set(false),
    });
  }
}
