import { CommonModule, DatePipe } from '@angular/common';
import { Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuditActivityReport, AuditSessionDay, AuditSessionDetail, AuditSessions, AuditSignIn } from '../../shared/models/audit.model';
import { OUTCOME_LABEL, OUTCOME_TONE } from './audit-meta';
import { AuditChart } from './audit-chart';

const PALETTE = ['#4aab90', '#5b8def', '#e0735f', '#8c6fd8', '#f0a23b', '#2aa7ad', '#9aa7a4', '#c46aa0', '#6fa83f', '#d9c13a'];

/**
 * The three charts of one person's trail (events per day, busiest hours, modules worked in). The page hands it the rows the
 * API aggregated; it only draws them, so a role never sees a figure the API did not return.
 */
@Component({
  selector: 'app-audit-activity-charts',
  standalone: true,
  imports: [CommonModule, AuditChart],
  styleUrls: ['./audit.scss'],
  template: `
    @if (!hasData()) {
      <div class="au-panel"><div class="au-state"><i class="bi bi-inbox" aria-hidden="true"></i><strong>No activity in this period</strong>Try a wider date range.</div></div>
    } @else {
      <div class="au-grid">
        <section class="au-panel au-col-8" aria-label="Events per day">
          <h2>Events per day</h2><div class="sub">Successful vs failed or denied</div>
          <app-audit-chart type="bar" [stacked]="true" [labels]="dayLabels()" [datasets]="dayDatasets()" label="Events per day, successful versus failed or denied" />
        </section>
        <section class="au-panel au-col-4" aria-label="Modules worked in">
          <h2>Modules worked in</h2><div class="sub">Share of events by module</div>
          <app-audit-chart type="doughnut" [labels]="moduleLabels()" [datasets]="moduleDatasets()" label="Events by module" />
        </section>
        <section class="au-panel au-col-12" aria-label="Busiest hours">
          <h2>Busiest hours of the day</h2><div class="sub">Events by hour, India time ({{ peak() }})</div>
          <app-audit-chart type="bar" [labels]="hourLabels()" [datasets]="hourDatasets()" label="Events by hour of day" />
        </section>
      </div>
    }
  `,
})
export class AuditActivityCharts {
  readonly report = input.required<Partial<AuditActivityReport>>();

  protected readonly hasData = computed(() => (this.report().by_day ?? []).some(d => d.total > 0));
  protected readonly dayLabels = computed(() => (this.report().by_day ?? []).map(d => d.day.slice(5).replace('-', '/')));
  protected readonly dayDatasets = computed(() => {
    const d = this.report().by_day ?? [];
    return [
      { label: 'Successful', data: d.map(x => x.success), backgroundColor: '#4aab90', borderColor: '#4aab90', borderRadius: 3 },
      { label: 'Failed / denied', data: d.map(x => x.failed), backgroundColor: '#e0735f', borderColor: '#e0735f', borderRadius: 3 },
    ];
  });
  protected readonly moduleLabels = computed(() => (this.report().by_module ?? []).map(m => m.name));
  protected readonly moduleDatasets = computed(() => [{ label: 'Events', data: (this.report().by_module ?? []).map(m => m.total), backgroundColor: PALETTE }]);
  protected readonly hourLabels = computed(() => (this.report().by_hour ?? []).map(h => String(h.hour).padStart(2, '0')));
  protected readonly hourDatasets = computed(() => [{ label: 'Events', data: (this.report().by_hour ?? []).map(h => h.total), backgroundColor: '#5b8def', borderRadius: 3 }]);
  /** "busiest 14:00-15:00", or "no activity" when every hour is empty. */
  protected readonly peak = computed(() => {
    const hours = this.report().by_hour ?? [];
    const top = hours.reduce((a, h) => (h.total > (a?.total ?? 0) ? h : a), null as { hour: number; total: number } | null);
    return top ? `busiest ${String(top.hour).padStart(2, '0')}:00-${String((top.hour + 1) % 24).padStart(2, '0')}:00` : 'no activity';
  });
}

/** Latest sign-ins. Device / IP columns appear only when the API returned them. */
@Component({
  selector: 'app-audit-sign-ins',
  standalone: true,
  imports: [CommonModule],
  styleUrls: ['./audit.scss'],
  template: `
    @if (!rows().length) {
      <div class="au-state"><i class="bi bi-box-arrow-in-right" aria-hidden="true"></i><strong>No sign-ins recorded</strong>No sign-in events fall in the recorded history.</div>
    } @else {
      <div class="au-scroll">
        <table class="au-table">
          <caption class="sr-only">Recent sign-ins</caption>
          <thead><tr><th scope="col">When</th><th scope="col">Outcome</th>@if (network()) { <th scope="col">Device</th><th scope="col">IP address</th> }</tr></thead>
          <tbody>
            @for (s of rows(); track s.id) {
              <tr>
                <td class="when">{{ s.occurred_at_display }}<span class="rel">{{ s.relative }}</span></td>
                <td><span class="au-badge" [ngClass]="outcomeTone[s.outcome]">{{ outcomeLabel[s.outcome] }}</span></td>
                @if (network()) { <td>{{ s.device || '-' }}</td><td>{{ s.ip || '-' }}</td> }
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
})
export class AuditSignIns {
  readonly rows = input.required<AuditSignIn[]>();
  protected readonly network = computed(() => this.rows().some(r => 'ip' in r || 'device' in r));
  protected readonly outcomeLabel = OUTCOME_LABEL;
  protected readonly outcomeTone = OUTCOME_TONE;
}


const AGO = (iso: string | null): string => {
  if (!iso) return '-';
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)} h ago`;
  return `${Math.floor(mins / 1440)} d ago`;
};
const LENGTH = (minutes: number | null): string => (minutes === null ? '-' : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`);
const ENDED: Record<string, { label: string; tone: string; icon: string }> = {
  active: { label: 'Active now', tone: 'green', icon: 'bi-broadcast' },
  logout: { label: 'Signed out', tone: 'gray', icon: 'bi-box-arrow-right' },
  timed_out: { label: 'Session expired', tone: 'orange', icon: 'bi-hourglass-bottom' },
};
const STATUS: Record<string, string> = { online: 'Online', idle: 'Idle', offline: 'Offline' };

/** Dashboard panel: who is online / offline and how many times each person signed in (one row per person). */
@Component({
  selector: 'app-audit-sessions',
  standalone: true,
  imports: [CommonModule, DatePipe, RouterLink, AuditChart],
  styleUrls: ['./audit.scss'],
  template: `
    @let k = data().kpis;
    <section class="au-tracker" aria-label="Sign-in tracker">
      <div class="au-trk-head">
        <div class="txt">
          <h2><i class="bi bi-person-badge" aria-hidden="true"></i> Sign-in tracker</h2>
          <div class="sub">Online = a session used in the last {{ k.online_window_minutes }} minutes. Each person appears once, with their sign-in count.</div>
          <div class="stack" aria-label="People online now">
            @for (u of onlineUsers(); track u.id) { <span class="av" [title]="u.name">{{ initials(u.name) }}</span> }
            @if (!onlineUsers().length) { <span class="none">Nobody online right now</span> }
            @if (k.online > onlineUsers().length) { <span class="av more">+{{ k.online - onlineUsers().length }}</span> }
          </div>
        </div>
        <div class="ring" [style.--p]="onlinePercent() + '%'" role="img" [attr.aria-label]="k.online + ' of ' + data().users.length + ' people online'">
          <div class="in"><strong>{{ k.online }}</strong><span>of {{ data().users.length }} online</span></div>
        </div>
      </div>
      <div class="au-live">
        <div class="tile on"><span class="pulse" aria-hidden="true"></span><div class="n">{{ k.online }}</div><div class="l">Online now</div></div>
        <div class="tile idle"><i class="bi bi-moon-stars" aria-hidden="true"></i><div class="n">{{ k.idle }}</div><div class="l">Idle</div></div>
        <div class="tile off"><i class="bi bi-power" aria-hidden="true"></i><div class="n">{{ k.offline }}</div><div class="l">Offline</div></div>
        <div class="tile"><i class="bi bi-box-arrow-in-right" aria-hidden="true"></i><div class="n">{{ k.sign_ins }}</div><div class="l">Sign-ins in period</div></div>
        <div class="tile warn"><i class="bi bi-hourglass-bottom" aria-hidden="true"></i><div class="n">{{ k.timed_out }}</div><div class="l">Sessions expired</div></div>
      </div>

      <div class="au-daily">
        <div class="au-daily-top">
          <h3 class="au-sub-h" style="margin:0">Sign-in activity</h3>
          <div class="au-seg" role="group" aria-label="Day">
            <button type="button" [class.on]="mode() === 'today'" (click)="mode.set('today')">Today</button>
            <button type="button" [class.on]="mode() === 'yesterday'" (click)="mode.set('yesterday')">Yesterday</button>
            <button type="button" [class.on]="mode() === 'range'" (click)="mode.set('range')">Whole period</button>
            <button type="button" [class.on]="mode() === 'day'" (click)="mode.set('day')">Pick a date</button>
          </div>
          @if (mode() === 'day') {
            <label class="sr-only" for="au-day-pick">Date</label>
            <input id="au-day-pick" class="au-input" style="width:auto" type="date" [value]="pickedDay()" [min]="data().daily[0]?.day" [max]="today()" (change)="pickedDay.set($any($event.target).value)" />
          }
        </div>
        @let v = view();
        <div class="au-daily-grid">
          <div class="stats">
            <div class="st"><strong>{{ v.sign_ins }}</strong><span>Sign-ins</span></div>
            <div class="st"><strong>{{ v.users }}</strong><span>People signed in</span></div>
            <div class="st"><strong>{{ v.sign_outs }}</strong><span>Sign-outs</span></div>
            <div class="st"><strong>{{ Math.max(v.sign_ins - v.sign_outs, 0) }}</strong><span>Left without signing out</span></div>
            <div class="who"><div class="cap">{{ v.label }}</div>
              @for (p of v.people; track p.id) { <span class="au-badge blue">{{ p.name }} <b>×{{ p.sign_ins }}</b></span> }
              @if (!v.people.length) { <span class="au-empty-val">Nobody signed in.</span> }
            </div>
          </div>
          <div class="chart"><app-audit-chart type="bar" [labels]="dayLabels()" [datasets]="dayDatasets()" label="Sign-ins and people per day" /></div>
        </div>
      </div>

      <div class="au-trk-body"><div class="main">
      <div class="au-seg" role="group" aria-label="Filter by status">
        @for (f of filters; track f.key) {
          <button type="button" [class.on]="filter() === f.key" [attr.aria-pressed]="filter() === f.key" (click)="filter.set(f.key)">{{ f.label }} <span class="n">{{ count(f.key) }}</span></button>
        }
      </div>

      @if (!rows().length) {
        <div class="au-state"><i class="bi bi-people" aria-hidden="true"></i><strong>No one to show</strong>No sign-ins match this view in the period.</div>
      } @else {
        <div class="au-scroll">
          <table class="au-table">
            <caption class="sr-only">Sign-in status per person</caption>
            <thead><tr><th scope="col">Person</th><th scope="col">Status</th><th scope="col">Times signed in</th><th scope="col">Signed out</th><th scope="col">Expired</th><th scope="col">Last sign-in</th><th scope="col">Last seen</th></tr></thead>
            <tbody>
              @for (u of rows(); track u.id) {
                <tr>
                  <td><span class="au-who"><span class="av" aria-hidden="true">{{ initials(u.name) }}<i class="dot" [ngClass]="u.status"></i></span>
                    <span><a class="au-link nm" [routerLink]="['/app/audit/users']" [queryParams]="{ u: 'user:' + u.id, tab: 'sessions' }">{{ u.name }}</a><span class="rl" style="display:block">{{ u.role || 'Staff' }}</span></span></span></td>
                  <td><span class="au-status" [ngClass]="u.status"><i aria-hidden="true"></i>{{ statusLabel[u.status] }}</span></td>
                  <td><strong class="au-count">{{ u.login_count }}</strong></td>
                  <td>{{ u.logout_count }}</td>
                  <td>@if (u.timed_out_count) { <span class="au-badge orange">{{ u.timed_out_count }}</span> } @else { <span class="au-empty-val">0</span> }</td>
                  <td class="when">{{ u.last_login_at | date: 'dd MMM, hh:mm a' }}<span class="rel">{{ ago(u.last_login_at) }}</span></td>
                  <td class="when">{{ u.status === 'online' ? 'Active now' : ago(u.last_seen_at) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }

      </div>
      <aside class="side" aria-label="Latest sessions">
      @if (data().recent_sessions.length) {
        <h3 class="au-sub-h" style="margin-top:0">Latest sessions</h3>
        <ul class="au-timeline">
          @for (s of data().recent_sessions; track $index) {
            <li [ngClass]="s.ended_by">
              <span class="ic"><i class="bi" [ngClass]="ended[s.ended_by].icon" aria-hidden="true"></i></span>
              <div class="tx"><strong>{{ s.name }}</strong> <span class="au-badge" [ngClass]="ended[s.ended_by].tone">{{ ended[s.ended_by].label }}</span>
                <div class="meta">{{ s.login_at | date: 'dd MMM, hh:mm a' }}@if (s.logout_at) { to {{ s.logout_at | date: 'hh:mm a' }} · {{ length(s.minutes) }} }@if (s.device) { · {{ s.device }} }</div></div>
            </li>
          }
        </ul>
      }
      </aside></div>
    </section>
  `,
})
export class AuditSessionsPanel {
  readonly data = input.required<AuditSessions>();
  protected readonly filter = signal<'all' | 'online' | 'idle' | 'offline'>('all');
  protected readonly filters: { key: 'all' | 'online' | 'idle' | 'offline'; label: string }[] = [
    { key: 'all', label: 'Everyone' }, { key: 'online', label: 'Online' }, { key: 'idle', label: 'Idle' }, { key: 'offline', label: 'Offline' },
  ];
  protected readonly rows = computed(() => this.data().users.filter(u => this.filter() === 'all' || u.status === this.filter()));
  protected readonly Math = Math;
  protected readonly mode = signal<'today' | 'yesterday' | 'range' | 'day'>('today');
  protected readonly pickedDay = signal('');
  protected readonly today = computed(() => this.data().today.day);
  protected readonly dayLabels = computed(() => this.data().daily.map(d => d.day.slice(5).split('-').reverse().join('/')));
  protected readonly dayDatasets = computed(() => [
    { label: 'Sign-ins', data: this.data().daily.map(d => d.sign_ins), backgroundColor: '#4aab90', borderRadius: 3 },
    { label: 'People', data: this.data().daily.map(d => d.users), backgroundColor: '#5b8def', borderRadius: 3 },
  ]);
  /** The numbers of the chosen day, or of the whole period (people merged, so a person shows once with a total). */
  protected readonly view = computed<{ sign_ins: number; sign_outs: number; users: number; people: AuditSessionDay['people']; label: string }>(() => {
    const d = this.data();
    const one = (x: AuditSessionDay | undefined, label: string) => ({ sign_ins: x?.sign_ins ?? 0, sign_outs: x?.sign_outs ?? 0, users: x?.users ?? 0, people: x?.people ?? [], label });
    switch (this.mode()) {
      case 'today': return one(d.today, 'Signed in today');
      case 'yesterday': return one(d.yesterday, 'Signed in yesterday');
      case 'day': {
        const day = this.pickedDay() || d.today.day;
        return one(d.daily.find(x => x.day === day) ?? (day === d.today.day ? d.today : day === d.yesterday.day ? d.yesterday : undefined), `Signed in on ${day}`);
      }
      default: {
        const merged = new Map<number, { id: number; name: string; sign_ins: number }>();
        for (const x of d.daily) for (const p of x.people) merged.set(p.id, { ...p, sign_ins: (merged.get(p.id)?.sign_ins ?? 0) + p.sign_ins });
        const people = [...merged.values()].sort((a, b) => b.sign_ins - a.sign_ins);
        return { sign_ins: d.daily.reduce((n, x) => n + x.sign_ins, 0), sign_outs: d.daily.reduce((n, x) => n + x.sign_outs, 0), users: people.length, people, label: 'Signed in during the period' };
      }
    }
  });
  protected readonly onlineUsers = computed(() => this.data().users.filter(u => u.status === 'online').slice(0, 8));
  protected readonly onlinePercent = computed(() => (this.data().users.length ? Math.round((this.data().kpis.online / this.data().users.length) * 100) : 0));
  protected readonly ended = ENDED;
  protected readonly statusLabel = STATUS;
  protected readonly ago = AGO;
  protected readonly length = LENGTH;
  protected initials(name: string): string {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase()).join('') || '?';
  }
  protected count(key: string): number {
    return key === 'all' ? this.data().users.length : this.data().users.filter(u => u.status === key).length;
  }
}

/** One person's sessions: sign-in count and each session (signed out, expired or still active). */
@Component({
  selector: 'app-audit-person-sessions',
  standalone: true,
  imports: [CommonModule, DatePipe],
  styleUrls: ['./audit.scss'],
  template: `
    @let d = detail();
    @if (!d) {
      <div class="au-state"><i class="bi bi-person-badge" aria-hidden="true"></i><strong>No session data</strong>This person has no staff login, or you may not see it.</div>
    } @else {
      <div class="au-live">
        <div class="tile" [ngClass]="d.status === 'online' ? 'on' : d.status === 'idle' ? 'idle' : 'off'"><span class="pulse" aria-hidden="true"></span><div class="n" style="font-size:1.05rem">{{ statusLabel[d.status] }}</div><div class="l">Now · seen {{ d.status === 'online' ? 'just now' : ago(d.last_seen_at) }}</div></div>
        <div class="tile"><i class="bi bi-box-arrow-in-right" aria-hidden="true"></i><div class="n">{{ d.login_count }}</div><div class="l">Times signed in</div></div>
        <div class="tile"><i class="bi bi-box-arrow-right" aria-hidden="true"></i><div class="n">{{ d.logout_count }}</div><div class="l">Signed out</div></div>
        <div class="tile warn"><i class="bi bi-hourglass-bottom" aria-hidden="true"></i><div class="n">{{ d.timed_out_count }}</div><div class="l">Sessions expired</div></div>
      </div>
      @if (!d.sessions.length) {
        <div class="au-state"><i class="bi bi-box-arrow-in-right" aria-hidden="true"></i><strong>No sign-ins in this period</strong>Pick a wider period under Timeline.</div>
      } @else {
        <ul class="au-timeline">
          @for (s of d.sessions; track $index) {
            <li [ngClass]="s.ended_by">
              <span class="ic"><i class="bi" [ngClass]="ended[s.ended_by].icon" aria-hidden="true"></i></span>
              <div class="tx"><strong>Session {{ d.login_count - $index }}</strong> <span class="au-badge" [ngClass]="ended[s.ended_by].tone">{{ ended[s.ended_by].label }}</span>
                <div class="meta">Signed in {{ s.login_at | date: 'dd MMM yyyy, hh:mm a' }}@if (s.logout_at) { · out {{ s.logout_at | date: 'hh:mm a' }} · {{ length(s.minutes) }} }@if (s.device) { · {{ s.device }} }@if (s.ip) { · {{ s.ip }} }</div></div>
            </li>
          }
        </ul>
      }
    }
  `,
})
export class AuditPersonSessions {
  readonly detail = input<AuditSessionDetail | null | undefined>(null);
  protected readonly ended = ENDED;
  protected readonly statusLabel = STATUS;
  protected readonly ago = AGO;
  protected readonly length = LENGTH;
}
