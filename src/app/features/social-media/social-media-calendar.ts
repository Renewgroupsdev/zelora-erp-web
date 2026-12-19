import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { ToastService } from '../../shared/common-services/toast.service';
import { SocialMediaContextService } from './social-media-context.service';
import { SocialMediaPostActions } from './social-media-post-actions.service';
import { SM_PLATFORM_ICON, SM_STATUS_LABEL, SM_STATUS_TONE, SmPlatform, SmPost, SmStatus, smError } from './social-media.models';
import { SocialMediaService } from './social-media.service';
import { smHm, smTime, smYmd } from './sm-format';

type View = 'month' | 'week' | 'day' | 'list';

/**
 * Content calendar: month / week / day / list views of scheduled and published posts (colour by status). A scheduled
 * post can be dragged to another day (keeps its time) or, in week / day view, to another hour; the API then
 * reschedules it with the same checks as the Reschedule button.
 */
@Component({
  selector: 'app-social-media-calendar',
  standalone: true,
  imports: [CommonModule, FormsModule],
  styleUrl: './social-media.scss',
  styles: [`
    .cal-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; padding: 12px 14px; }
    .cal-head h3 { margin: 0; font-size: 16px; font-weight: 800; min-width: 180px; }
    .month { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); border-top: 1px solid var(--card-border); }
    .dow { padding: 8px; font-size: 11.5px; font-weight: 700; color: var(--text-muted); text-transform: uppercase; border-bottom: 1px solid var(--card-border); }
    .day { min-height: 118px; border-right: 1px solid var(--card-border); border-bottom: 1px solid var(--card-border); padding: 6px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .day.out { background: color-mix(in srgb, var(--border-soft) 45%, transparent); }
    .day.today .num { background: var(--sm-fb); color: #fff; }
    .day.drop { outline: 2px dashed var(--wa-teal); outline-offset: -3px; background: var(--wa-tint); }
    .num { align-self: flex-start; font-size: 12px; font-weight: 700; padding: 1px 7px; border-radius: 99px; color: var(--text-dark); }
    .ev { display: flex; align-items: center; gap: 5px; padding: 3px 6px; border-radius: 7px; font-size: 11.5px; cursor: pointer; border-left: 3px solid var(--status-gray-text, #888); background: var(--border-soft); color: var(--text-dark); min-width: 0; }
    .ev img { width: 20px; height: 20px; border-radius: 4px; object-fit: cover; flex: none; }
    .ev span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ev[draggable=true] { cursor: grab; }
    .ev.blue { border-color: #2563eb; background: #e6f0ff; } .ev.green { border-color: #1e9e6a; background: #e3f6ec; }
    .ev.red { border-color: #c0392b; background: #fde8e6; } .ev.orange { border-color: #c77700; background: #fff3df; }
    :host-context(.dark) .ev { color: #111; }
    .more { font-size: 11px; color: var(--text-muted); background: none; border: 0; text-align: left; cursor: pointer; padding: 0 4px; }
    .grid-time { display: grid; grid-template-columns: 64px repeat(var(--cols), minmax(0, 1fr)); border-top: 1px solid var(--card-border); max-height: 640px; overflow-y: auto; }
    .slot-label { font-size: 11px; color: var(--text-muted); padding: 4px 6px; border-bottom: 1px solid var(--card-border); text-align: right; }
    .slot { min-height: 44px; border-left: 1px solid var(--card-border); border-bottom: 1px solid var(--card-border); padding: 3px; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .slot.drop { background: var(--wa-tint); }
    .col-head { position: sticky; top: 0; background: var(--app-surface-solid, #fff); z-index: 1; padding: 8px; font-size: 12px; font-weight: 700; text-align: center; border-left: 1px solid var(--card-border); border-bottom: 1px solid var(--card-border); }
    .legend { display: flex; gap: 10px; flex-wrap: wrap; padding: 0 14px 12px; font-size: 11.5px; color: var(--text-muted); }
    .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 4px; vertical-align: -1px; }
    @media (max-width: 720px) { .day { min-height: 70px; } .ev span { display: none; } }
  `],
  template: `
    <section class="wa-card">
      <div class="cal-head">
        <div class="sm-row">
          <button type="button" class="sm-icon-btn" (click)="shift(-1)" aria-label="Previous"><i class="bi bi-chevron-left"></i></button>
          <button type="button" class="wa-btn" (click)="goToday()">Today</button>
          <button type="button" class="sm-icon-btn" (click)="shift(1)" aria-label="Next"><i class="bi bi-chevron-right"></i></button>
          <h3>{{ heading() }}</h3>
        </div>
        <div class="sm-row" style="flex-wrap: wrap">
          <select class="wa-input" style="width: auto" [ngModel]="platform()" (ngModelChange)="platform.set($event || null)" aria-label="Platform">
            <option [ngValue]="null">All platforms</option><option ngValue="facebook">Facebook</option><option ngValue="instagram">Instagram</option>
          </select>
          <select class="wa-input" style="width: auto" [ngModel]="status()" (ngModelChange)="status.set($event || null)" aria-label="Status">
            <option [ngValue]="null">All statuses</option>@for (s of statuses; track s) { <option [ngValue]="s">{{ labels[s] }}</option> }
          </select>
          <div class="sm-seg" role="group" aria-label="View">
            @for (v of views; track v[0]) { <button type="button" [class.on]="view() === v[0]" (click)="view.set(v[0])">{{ v[1] }}</button> }
          </div>
        </div>
      </div>
      <div class="legend">
        <span><i style="background: #2563eb"></i>Scheduled</span><span><i style="background: #c77700"></i>Publishing / retry</span>
        <span><i style="background: #1e9e6a"></i>Published</span><span><i style="background: #c0392b"></i>Failed</span><span><i style="background: #888"></i>Cancelled</span>
        @if (canPublish) { <span><i class="bi bi-arrows-move" style="width: auto; background: none"></i> Drag a scheduled post to move it</span> }
      </div>

      @if (error()) { <div class="wa-alert red" style="margin: 0 14px 12px"><i class="bi bi-exclamation-triangle"></i><span>{{ error() }}</span></div> }
      @if (loading()) { <div class="wa-skeleton" style="height: 420px; margin: 0 14px 14px"></div> }
      @else {
        @switch (view()) {
          @case ('month') {
            <div class="month" role="grid">
              @for (d of weekdays; track d) { <div class="dow" role="columnheader">{{ d }}</div> }
              @for (cell of monthCells(); track cell.ymd) {
                <div class="day" role="gridcell" [class.out]="!cell.inMonth" [class.today]="cell.ymd === todayYmd" [class.drop]="dropTarget() === cell.ymd"
                     (dragover)="allowDrop($event, cell.ymd)" (dragleave)="dropTarget.set(null)" (drop)="dropOn($event, cell.ymd, null)">
                  <span class="num">{{ cell.day }}</span>
                  @for (p of (byDay().get(cell.ymd) ?? []).slice(0, 3); track p.id) { <ng-container *ngTemplateOutlet="evTpl; context: { p }" /> }
                  @if ((byDay().get(cell.ymd)?.length ?? 0) > 3) { <button type="button" class="more" (click)="openDay(cell.ymd)">+{{ byDay().get(cell.ymd)!.length - 3 }} more</button> }
                </div>
              }
            </div>
          }
          @case ('list') {
            @if (!posts().length) { <div class="wa-empty"><span class="wa-empty-icon"><i class="bi bi-calendar3"></i></span><h3>Nothing in this month</h3></div> }
            <div class="sm-table-wrap"><table class="sm-table">
              <thead><tr><th>Date</th><th>Time</th><th>Post</th><th>Platforms</th><th>Status</th></tr></thead>
              <tbody>
                @for (p of posts(); track p.id) {
                  <tr class="click" (click)="open(p)">
                    <td>{{ dayLabel(at(p)) }}</td><td>{{ time(at(p)) }}</td>
                    <td><div class="sm-row"><span class="sm-thumb" style="width: 40px; height: 40px">@if (p.thumbnail_url) { <img [src]="p.thumbnail_url" alt=""> } @else { <i class="bi bi-file-text"></i> }</span><span class="sm-caption">{{ p.caption || p.post_title || '(no caption)' }}</span></div></td>
                    <td>@for (r of p.platforms; track r.id) { <i class="bi" [class]="icons[r.platform]" style="margin-right: 6px"></i> }</td>
                    <td><span class="wa-pill" [class]="tones[p.status]">{{ labels[p.status] }}</span></td>
                  </tr>
                }
              </tbody>
            </table></div>
          }
          @default {
            <div class="grid-time" [style.--cols]="columns().length">
              <div class="col-head"></div>
              @for (c of columns(); track c) { <div class="col-head" [style.color]="c === todayYmd ? 'var(--sm-fb)' : null">{{ dayLabel(c + 'T12:00:00') }}</div> }
              @for (h of hours; track h) {
                <div class="slot-label">{{ hourLabel(h) }}</div>
                @for (c of columns(); track c) {
                  <div class="slot" [class.drop]="dropTarget() === c + h" (dragover)="allowDrop($event, c + h)" (dragleave)="dropTarget.set(null)" (drop)="dropOn($event, c, h)">
                    @for (p of byHour().get(c + '|' + h) ?? []; track p.id) { <ng-container *ngTemplateOutlet="evTpl; context: { p }" /> }
                  </div>
                }
              }
            </div>
          }
        }
      }
    </section>

    <ng-template #evTpl let-p="p">
      <div class="ev" [class]="toneOf(p.status)" [attr.draggable]="draggable(p)" (dragstart)="dragStart($event, p)" (click)="open(p)" (keydown.enter)="open(p)" tabindex="0"
           [title]="labelOf(p.status) + ' · ' + time(at(p)) + ' · ' + (p.caption || '')">
        @for (r of p.platforms; track r.id) { <i class="bi" [class]="iconOf(r.platform)"></i> }
        @if (p.thumbnail_url) { <img [src]="p.thumbnail_url" alt=""> }
        <span><b>{{ time(at(p)) }}</b> {{ p.caption || p.post_title || '(no caption)' }}</span>
      </div>
    </ng-template>
  `,
})
export class SocialMediaCalendar {
  readonly ctx = inject(SocialMediaContextService);
  private readonly api = inject(SocialMediaService);
  private readonly actions = inject(SocialMediaPostActions);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly canPublish = inject(AuthService).hasActionAccess('publish-social-media-posts');
  readonly icons = SM_PLATFORM_ICON;
  readonly labels = SM_STATUS_LABEL;
  readonly tones = SM_STATUS_TONE;
  readonly statuses: SmStatus[] = ['SCHEDULED', 'PROCESSING', 'PUBLISHING', 'PUBLISHED', 'FAILED', 'RETRY_PENDING', 'CANCELLED'];
  readonly views: [View, string][] = [['month', 'Month'], ['week', 'Week'], ['day', 'Day'], ['list', 'List']];
  readonly weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  readonly hours = Array.from({ length: 24 }, (_, i) => i);

  readonly view = signal<View>('month');
  readonly anchor = signal(this.ymd(new Date()));   // a day inside the shown period
  readonly platform = signal<SmPlatform | null>(null);
  readonly status = signal<SmStatus | null>(null);
  readonly posts = signal<SmPost[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly dropTarget = signal<string | null>(null);
  todayYmd = this.ymd(new Date());
  private dragging: SmPost | null = null;

  /** First and last day loaded: the whole grid of the month (or the week / day). */
  readonly range = computed(() => {
    const a = this.parse(this.anchor());
    if (this.view() === 'day') return { from: this.anchor(), to: this.anchor() };
    if (this.view() === 'week') { const s = this.monday(a); return { from: this.fmt(s), to: this.fmt(this.addDays(s, 6)) }; }
    const first = new Date(a.getFullYear(), a.getMonth(), 1);
    const last = new Date(a.getFullYear(), a.getMonth() + 1, 0);
    return { from: this.fmt(this.monday(first)), to: this.fmt(this.addDays(this.monday(last), 6)) };
  });

  readonly heading = computed(() => {
    const a = this.parse(this.anchor());
    if (this.view() === 'day') return a.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    if (this.view() === 'week') { const r = this.range(); return `${this.parse(r.from).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – ${this.parse(r.to).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`; }
    return a.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  });

  readonly monthCells = computed(() => {
    const r = this.range();
    const month = this.parse(this.anchor()).getMonth();
    const out: { ymd: string; day: number; inMonth: boolean }[] = [];
    for (let d = this.parse(r.from); this.fmt(d) <= r.to; d = this.addDays(d, 1)) out.push({ ymd: this.fmt(d), day: d.getDate(), inMonth: d.getMonth() === month });
    return out;
  });

  readonly columns = computed(() => {
    const r = this.range();
    const out: string[] = [];
    for (let d = this.parse(r.from); this.fmt(d) <= r.to; d = this.addDays(d, 1)) out.push(this.fmt(d));
    return out;
  });

  readonly byDay = computed(() => {
    const map = new Map<string, SmPost[]>();
    for (const p of this.posts()) { const k = this.ymd(new Date(this.at(p))); map.set(k, [...(map.get(k) ?? []), p]); }
    return map;
  });

  readonly byHour = computed(() => {
    const map = new Map<string, SmPost[]>();
    for (const p of this.posts()) {
      const d = new Date(this.at(p));
      const k = `${this.ymd(d)}|${Number(smHm(d, this.ctx.timezone()).slice(0, 2))}`;
      map.set(k, [...(map.get(k) ?? []), p]);
    }
    return map;
  });

  constructor() {
    effect(() => {
      const params = { ...this.range(), connection_id: this.ctx.connectionId(), platform: this.platform(), status: this.status() };
      untracked(() => this.load(params));
    });
  }

  load(params: { from: string; to: string; connection_id: number | null; platform: SmPlatform | null; status: SmStatus | null }): void {
    this.loading.set(true);
    this.api.calendar(params).subscribe({
      next: posts => { this.posts.set(posts); this.error.set(null); this.loading.set(false); },
      error: err => { this.error.set(smError(err)); this.loading.set(false); },
    });
  }

  private reload(): void { this.load({ ...this.range(), connection_id: this.ctx.connectionId(), platform: this.platform(), status: this.status() }); }

  // ---- navigation
  shift(n: number): void {
    const a = this.parse(this.anchor());
    const next = this.view() === 'month' ? new Date(a.getFullYear(), a.getMonth() + n, 1) : this.addDays(a, n * (this.view() === 'week' ? 7 : 1));
    this.anchor.set(this.fmt(next));
  }
  goToday(): void { this.anchor.set(this.todayYmd); }
  openDay(ymd: string): void { this.anchor.set(ymd); this.view.set('day'); }
  open(p: SmPost): void { this.router.navigate(['../post', p.id], { relativeTo: this.route }); }

  // ---- drag to reschedule
  draggable(p: SmPost): boolean { return this.canPublish && p.editable && ['SCHEDULED', 'RETRY_PENDING'].includes(p.status); }

  dragStart(e: DragEvent, p: SmPost): void {
    if (!this.draggable(p)) { e.preventDefault(); return; }
    this.dragging = p;
    e.dataTransfer?.setData('text/plain', String(p.id));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  }

  allowDrop(e: DragEvent, key: string): void { if (this.dragging) { e.preventDefault(); this.dropTarget.set(key); } }

  /** Drops on a day (keeps the post's time) or an hour slot (that hour, same minutes). */
  dropOn(e: DragEvent, ymd: string, hour: number | null): void {
    e.preventDefault();
    this.dropTarget.set(null);
    const p = this.dragging;
    this.dragging = null;
    if (!p) return;
    const tz = this.ctx.timezone();
    const current = smHm(new Date(this.at(p)), tz);
    const time = hour === null ? current : `${String(hour).padStart(2, '0')}:${current.slice(3)}`;
    if (ymd === this.ymd(new Date(this.at(p))) && time === current) return;
    if (`${ymd}T${time}` < `${this.todayYmd}T${smHm(new Date(), tz)}`) { this.toast.warning('Choose a future time', 'Posts cannot be moved into the past.'); return; }
    this.toast.confirm('Move this post?', `New time: ${this.parse(ymd).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time} (${tz}).`, 'Move').then(ok => {
      if (ok) this.actions.reschedule(p, ymd, time, tz).subscribe(r => { if (r) this.reload(); });
    });
  }

  // ---- helpers (days are in the planner timezone)
  toneOf(s: string): string { return this.tones[s as SmStatus] ?? ''; }
  labelOf(s: string): string { return this.labels[s as SmStatus] ?? s; }
  iconOf(p: string): string { return this.icons[p as SmPlatform] ?? ''; }
  at(p: SmPost): string { return p.scheduled_at ?? p.published_at ?? p.created_at ?? ''; }
  time(iso: string): string { return smTime(iso, this.ctx.timezone()); }
  dayLabel(iso: string): string { return new Date(iso).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: this.ctx.timezone() }); }
  hourLabel(h: number): string { return `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`; }
  private ymd(d: Date): string { return smYmd(d, this.ctx?.timezone() ?? 'Asia/Kolkata'); }
  private parse(ymd: string): Date { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d); }
  private fmt(d: Date): string { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  private addDays(d: Date, n: number): Date { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  private monday(d: Date): Date { return this.addDays(d, -((d.getDay() + 6) % 7)); }
}
