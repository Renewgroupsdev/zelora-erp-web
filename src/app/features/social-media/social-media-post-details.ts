import { CommonModule, JsonPipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { ToastService } from '../../shared/common-services/toast.service';
import { SocialMediaContextService } from './social-media-context.service';
import { SocialMediaPostActions } from './social-media-post-actions.service';
import { SocialMediaPostPreview } from './social-media-post-preview';
import { SocialMediaScheduleDialog, SmScheduleValue } from './social-media-schedule-dialog';
import { SM_PLATFORM_ICON, SM_STATUS_LABEL, SM_STATUS_TONE, SM_TYPE_LABEL, SmLog, SmPost, smError } from './social-media.models';
import { SocialMediaService } from './social-media.service';
import { smBytes, smDate, smTime } from './sm-format';

/** One post: preview per platform, state and Meta ids, errors, insights and the full publish log. */
@Component({
  selector: 'app-social-media-post-details',
  standalone: true,
  imports: [CommonModule, JsonPipe, RouterLink, SocialMediaPostPreview, SocialMediaScheduleDialog],
  styleUrl: './social-media.scss',
  template: `
    <div class="sm-row"><a class="wa-btn" routerLink="../../scheduled"><i class="bi bi-arrow-left"></i> Back</a></div>
    @if (loading()) { <div class="wa-skeleton" style="height: 320px"></div> }
    @else if (error()) { <div class="wa-alert red" role="alert"><i class="bi bi-exclamation-triangle"></i><span>{{ error() }}</span></div> }
    @else if (post(); as p) {
      <div class="sm-grid">
        <div class="sm-page">
          <section class="wa-card sm-card">
            <div class="sm-card-head">
              <div><h3>{{ p.post_title || typeLabel[p.post_type] }} <span class="wa-pill" [class]="tone[p.status]">{{ statusLabel[p.status] }}</span></h3>
                <p>{{ p.account?.page_name }} · {{ typeLabel[p.post_type] }} · created by {{ p.created_by || '—' }}</p></div>
              <div class="sm-actions">
                @if (p.editable && canManage) { <a class="wa-btn" [routerLink]="['../../edit', p.id]"><i class="bi bi-pencil"></i> Edit</a> }
                @if (p.editable && canPublish) {
                  <button type="button" class="wa-btn" (click)="dlg.show(p.scheduled_at)"><i class="bi bi-calendar-event"></i> {{ p.scheduled_at ? 'Reschedule' : 'Schedule' }}</button>
                  <button type="button" class="wa-btn primary" (click)="run(actions.publishNow(p))"><i class="bi bi-send"></i> Publish now</button>
                }
                @if (p.status === 'FAILED' && canPublish) { <button type="button" class="wa-btn" (click)="run(actions.retry(p))"><i class="bi bi-arrow-clockwise"></i> Retry</button> }
                @if (cancellable() && canPublish) { <button type="button" class="wa-btn" (click)="run(actions.cancel(p))"><i class="bi bi-x-circle"></i> Cancel</button> }
                @if (canDelete && p.status !== 'PROCESSING' && p.status !== 'PUBLISHING') { <button type="button" class="wa-btn" (click)="remove(p)"><i class="bi bi-trash3"></i></button> }
              </div>
            </div>
            <dl class="sm-kv">
              <dt>Scheduled</dt><dd>{{ p.scheduled_at ? when(p.scheduled_at) + ' (' + p.timezone + ')' : '—' }}</dd>
              <dt>Published</dt><dd>{{ p.published_at ? when(p.published_at) : '—' }}</dd>
              <dt>Caption</dt><dd style="white-space: pre-wrap">{{ p.caption || '—' }}</dd>
              @if (p.hashtags.length) { <dt>Hashtags</dt><dd>{{ tags(p) }}</dd> }
              @if (p.link_url) { <dt>Website</dt><dd><a [href]="p.link_url" target="_blank" rel="noopener">{{ p.link_url }}</a></dd> }
              @if (p.first_comment) { <dt>First comment</dt><dd>{{ p.first_comment }}</dd> }
              <dt>Media</dt><dd>@for (m of p.media; track m.id) { {{ m.original_name || m.media_type }} ({{ bytes(m.file_size) }}@if (m.width) { , {{ m.width }}×{{ m.height }} }) @if (m.converted_to_jpeg) { <span class="wa-pill plain">JPEG copy for Instagram</span> }<br> } @empty { — }</dd>
              <dt>Last updated</dt><dd>{{ when(p.updated_at) }} @if (p.updated_by) { by {{ p.updated_by }} }</dd>
            </dl>
          </section>

          @for (r of p.platforms; track r.id) {
            <section class="wa-card sm-card">
              <div class="sm-card-head">
                <h3><span class="sm-platform" [class]="r.platform"><i class="bi" [class]="icons[r.platform]"></i></span> {{ r.platform === 'instagram' ? 'Instagram' : 'Facebook' }}
                  <span class="wa-pill" [class]="tone[r.status]">{{ statusLabel[r.status] }}</span></h3>
                @if (r.permalink) { <a class="wa-btn" [href]="r.permalink" target="_blank" rel="noopener"><i class="bi bi-box-arrow-up-right"></i> View on {{ r.platform === 'instagram' ? 'Instagram' : 'Facebook' }}</a> }
              </div>
              <dl class="sm-kv">
                <dt>Publishing</dt><dd>{{ r.schedule_mode === 'native' ? 'Held by Meta until the time' : r.schedule_mode === 'app' ? 'Published by this system' : '—' }}</dd>
                <dt>Meta id</dt><dd class="wa-mono">{{ r.platform_post_id || '—' }}</dd>
                @if (r.attempts) { <dt>Attempts</dt><dd>{{ r.attempts }} @if (r.next_attempt_at) { · next {{ when(r.next_attempt_at) }} }</dd> }
                @if (r.error_message) { <dt>Problem</dt><dd class="sm-error">{{ r.error_message }}</dd> }
                @if (r.meta_error_message && isAdmin) { <dt>Meta error</dt><dd class="wa-mono">#{{ r.error_code }}@if (r.error_subcode) { /{{ r.error_subcode }} } {{ r.meta_error_message }}</dd> }
              </dl>
              @if (r.status === 'PUBLISHED') {
                <div class="sm-card-head" style="margin: 14px 0 8px"><h3 style="font-size: 13.5px">Insights</h3>
                  <button type="button" class="wa-btn" (click)="refreshInsights()" [disabled]="refreshing()"><i class="bi bi-arrow-repeat"></i> Refresh</button></div>
                @if (r.insights; as ins) {
                  <div class="sm-metrics">@for (m of metrics(ins.metrics); track m[0]) { <div class="sm-metric"><span>{{ m[0].replace('_', ' ') }}</span><b>{{ m[1] | number }}</b></div> }</div>
                  @if (ins.unavailable) { <small class="wa-muted">Not available from Meta: {{ unavailable(ins.unavailable) }}</small><br> }
                  <small class="wa-muted">Read from Meta {{ when(ins.retrieved_at) }}</small>
                } @else { <p class="wa-muted" style="font-size: 12.5px">Not read yet. Refresh to read the metrics from Meta.</p> }
              }
            </section>
          }

          <section class="wa-card sm-card">
            <div class="sm-card-head"><h3>Publishing log</h3><button type="button" class="wa-btn" (click)="loadLogs()"><i class="bi bi-arrow-repeat"></i></button></div>
            @for (l of logs(); track l.id) {
              <div class="sm-log" [class]="l.status">
                <b>{{ l.action.replace('_', ' ') }}</b> @if (l.platform) { · {{ l.platform }} } · <span class="wa-muted">{{ when(l.attempted_at) }}@if (l.user) { · {{ l.user }} }</span>
                @if (l.error_message) { <div class="sm-error">@if (l.error_code) { #{{ l.error_code }} } {{ l.error_message }}</div> }
                @if (isAdmin && (l.request || l.response)) {
                  <details><summary class="wa-muted">Request / response</summary><pre>{{ { request: l.request, response: l.response } | json }}</pre></details>
                }
              </div>
            } @empty { <p class="wa-muted">No activity yet.</p> }
          </section>
        </div>

        <div class="sm-page">
          @for (r of p.platforms; track r.id) {
            <section class="wa-card sm-card">
              <div class="sm-card-head"><h3>{{ r.platform === 'instagram' ? 'Instagram' : 'Facebook' }} preview</h3></div>
              <app-social-media-post-preview [platform]="r.platform" [format]="p.post_type" [caption]="captionFor(p, r.platform_caption)" [link]="p.link_url"
                [media]="previewMedia(p, r.platform)" [name]="r.platform === 'instagram' ? (p.account?.instagram_username ?? 'instagram') : (p.account?.page_name ?? 'Page')"
                [picture]="r.platform === 'instagram' ? (p.account?.instagram_picture_url ?? null) : (p.account?.page_picture_url ?? null)" />
            </section>
          }
        </div>
      </div>
      <app-social-media-schedule-dialog #dlg [busy]="saving()" [defaultTimezone]="ctx.timezone()" (confirmed)="saveSchedule($event)" />
    }
  `,
})
export class SocialMediaPostDetails implements OnInit, OnDestroy {
  readonly ctx = inject(SocialMediaContextService);
  private readonly api = inject(SocialMediaService);
  readonly actions = inject(SocialMediaPostActions);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  readonly canManage = this.auth.hasActionAccess('manage-social-media-posts');
  readonly canPublish = this.auth.hasActionAccess('publish-social-media-posts');
  readonly canDelete = this.auth.hasActionAccess('delete-social-media-posts');
  readonly isAdmin = this.auth.hasActionAccess('manage-meta-integration');
  readonly icons = SM_PLATFORM_ICON;
  readonly statusLabel = SM_STATUS_LABEL;
  readonly tone = SM_STATUS_TONE;
  readonly typeLabel = SM_TYPE_LABEL;
  readonly dlg = viewChild.required<SocialMediaScheduleDialog>('dlg');

  readonly post = signal<SmPost | null>(null);
  readonly logs = signal<SmLog[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);
  readonly refreshing = signal(false);
  readonly cancellable = computed(() => { const p = this.post(); return !!p && ['DRAFT', 'SCHEDULED', 'RETRY_PENDING', 'FAILED'].includes(p.status) && !p.platforms.some(r => r.status === 'PUBLISHED'); });
  private id = 0;
  private poll?: ReturnType<typeof setInterval>;

  ngOnInit(): void {
    this.id = Number(this.route.snapshot.paramMap.get('id'));
    this.load();
    this.poll = setInterval(() => { const s = this.post()?.status; if (s === 'PROCESSING' || s === 'PUBLISHING') this.load(true); }, 10000);
  }

  ngOnDestroy(): void { clearInterval(this.poll); }

  load(quiet = false): void {
    if (!quiet) this.loading.set(true);
    this.api.get(this.id).subscribe({
      next: p => { this.post.set(p); this.loading.set(false); this.error.set(null); this.loadLogs(); },
      error: err => { this.error.set(err?.status === 404 ? 'This post does not exist or was deleted.' : smError(err)); this.loading.set(false); },
    });
  }

  loadLogs(): void { this.api.logs(this.id).subscribe({ next: l => this.logs.set(l), error: () => this.logs.set([]) }); }

  run(call: import('rxjs').Observable<SmPost | null>): void { call.subscribe(p => { if (p) this.load(true); }); }
  remove(p: SmPost): void { this.actions.remove(p).subscribe(ok => { if (ok) this.router.navigate(['../../scheduled'], { relativeTo: this.route }); }); }

  saveSchedule(v: SmScheduleValue): void {
    const p = this.post(); if (!p) return;
    this.saving.set(true);
    this.actions.reschedule(p, v.date, v.time, v.timezone).subscribe(r => { this.saving.set(false); if (r) { this.dlg().close(); this.load(true); } });
  }

  refreshInsights(): void {
    this.refreshing.set(true);
    this.api.refreshInsights(this.id).subscribe({
      next: r => { this.refreshing.set(false); this.post.set(r.data); this.toast.success('Insights refreshed'); },
      error: err => { this.refreshing.set(false); if (err?.error?.data) this.post.set(err.error.data); this.toast.error('Could not read insights', smError(err)); },
    });
  }

  metrics(m: Record<string, any>): [string, number][] { return Object.entries(m).filter(([k, v]) => !k.endsWith('_breakdown') && typeof v === 'number') as [string, number][]; }
  unavailable(u: Record<string, string>): string { return Object.keys(u).join(', '); }
  when(iso: string | null): string { return iso ? `${smDate(iso, this.ctx.timezone())}, ${smTime(iso, this.ctx.timezone())}` : ''; }
  bytes(n: number): string { return smBytes(n); }
  tags(p: SmPost): string { return p.hashtags.map(t => '#' + t.replace(/^#/, '')).join(' '); }
  captionFor(p: SmPost, own: string | null): string { const tags = this.tags(p); return [own || p.caption || '', tags].filter(Boolean).join('\n\n'); }
  previewMedia(p: SmPost, platform: string) { return p.media.filter(m => !m.platform || m.platform === platform); }
}
