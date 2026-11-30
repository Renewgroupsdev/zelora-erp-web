import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subject, Subscription, debounceTime } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import { WhatsAppApiService } from '../whatsapp-api.service';
import { WhatsAppContextService } from '../whatsapp-context.service';
import { AutoFlowSummary, AutoJourney, AutoJourneyDetail, AutoLogEntry, JOURNEY_STATUS, JourneyFilter, NODE_META } from './automation.models';

const FILTERS: { key: JourneyFilter | ''; label: string }[] = [
  { key: '', label: 'All' }, { key: 'active', label: 'Active' }, { key: 'completed', label: 'Completed' },
  { key: 'pending_payment', label: 'Pending payment' }, { key: 'failed_payment', label: 'Failed payment' },
  { key: 'abandoned', label: 'Abandoned' }, { key: 'replied', label: 'Customer replied' }, { key: 'paused', label: 'Paused' },
  { key: 'stopped', label: 'Stopped' }, { key: 'test', label: 'Tests' },
];

const EVENT_LABEL: Partial<Record<string, string>> = {
  started: 'Journey started', template_sent: 'Template sent', button_clicked: 'Button clicked', list_selected: 'Picked from the list',
  transition: 'Moved on', condition: 'Condition checked', waiting: 'Waiting', payment_link_sent: 'Payment link sent',
  payment_paid: 'Payment received', payment_failed: 'Payment failed', payment_expired: 'Payment link expired', payment_cancelled: 'Payment link cancelled',
  appointment_dates_sent: 'Dates offered', appointment_times_sent: 'Times offered', appointment_booked: 'Appointment booked',
  appointment_declined: 'Did not book', completed: 'Completed', stopped: 'Stopped', paused: 'Paused', resumed: 'Resumed',
  held: 'Held', skipped: 'Not sent', error: 'Problem', abandoned: 'Abandoned',
};

/**
 * Automation tracking: every customer's journey (filters, list, timeline) and - with ?view=logs - the execution log of
 * all journeys (problems first). The timeline shows each message's delivery / read state.
 */
@Component({
  selector: 'app-wa-automation-journeys',
  standalone: true,
  imports: [FormsModule, DatePipe, DecimalPipe, RouterLink],
  templateUrl: './wa-automation-journeys.html',
  styleUrl: './wa-automation-journeys.scss',
})
export class WaAutomationJourneys implements OnInit, OnDestroy {
  private readonly api = inject(WhatsAppApiService);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly ctx = inject(WhatsAppContextService);

  readonly FILTERS = FILTERS;
  readonly STATUS = JOURNEY_STATUS;
  readonly META = NODE_META;
  readonly EVENT_LABEL = EVENT_LABEL;

  readonly view = signal<'journeys' | 'logs'>('journeys');
  readonly flows = signal<AutoFlowSummary[]>([]);
  readonly flowId = signal<number | null>(null);
  readonly filter = signal<JourneyFilter | ''>('');
  readonly search = signal('');
  readonly page = signal(1);
  readonly loading = signal(true);
  readonly items = signal<AutoJourney[]>([]);
  readonly counts = signal<Partial<Record<JourneyFilter, number>>>({});
  readonly total = signal(0);
  readonly lastPage = signal(1);
  readonly detail = signal<AutoJourneyDetail | null>(null);
  readonly busy = signal(false);

  readonly logLevel = signal<'problems' | 'customer' | 'all'>('problems');
  readonly logs = signal<AutoLogEntry[]>([]);

  readonly canManage = computed(() => this.auth.hasActionAccess('manage-whatsapp-automation'));

  private readonly search$ = new Subject<string>();
  private readonly subs = new Subscription();

  ngOnInit(): void {
    this.ctx.load();
    const q = this.route.snapshot.queryParamMap;
    this.view.set(q.get('view') === 'logs' ? 'logs' : 'journeys');
    this.flowId.set(Number(q.get('flow')) || null);
    this.filter.set((q.get('filter') as JourneyFilter) || '');
    this.api.automations({ account_id: this.ctx.accountId() }).subscribe({ next: f => this.flows.set(f) });
    this.subs.add(this.search$.pipe(debounceTime(300)).subscribe(v => { this.search.set(v); this.page.set(1); this.load(); }));
    this.load();
    const open = Number(q.get('journey'));
    if (open) this.open(open);
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
  }

  setView(v: 'journeys' | 'logs'): void {
    this.view.set(v);
    this.page.set(1);
    this.syncUrl();
    this.load();
  }

  setFlow(id: number | null): void {
    this.flowId.set(id);
    this.page.set(1);
    this.syncUrl();
    this.load();
  }

  setFilter(f: JourneyFilter | ''): void {
    this.filter.set(f);
    this.page.set(1);
    this.syncUrl();
    this.load();
  }

  setLevel(l: 'problems' | 'customer' | 'all'): void {
    this.logLevel.set(l);
    this.page.set(1);
    this.load();
  }

  onSearch(v: string): void {
    this.search$.next(v);
  }

  go(page: number): void {
    this.page.set(page);
    this.load();
  }

  load(): void {
    this.loading.set(true);
    if (this.view() === 'logs') {
      this.api.automationLogs({ flow_id: this.flowId(), level: this.logLevel(), page: this.page(), account_id: this.ctx.accountId() }).subscribe({
        next: r => { this.logs.set(r.items); this.total.set(r.total); this.lastPage.set(r.last_page); this.loading.set(false); },
        error: err => { this.loading.set(false); this.toast.error('Could not load the log', err?.error?.message); },
      });
      return;
    }
    this.api.automationJourneys({ flow_id: this.flowId(), filter: this.filter() || null, search: this.search(), page: this.page(), account_id: this.ctx.accountId() }).subscribe({
      next: r => { this.items.set(r.items); this.counts.set(r.counts); this.total.set(r.total); this.lastPage.set(r.last_page); this.loading.set(false); },
      error: err => { this.loading.set(false); this.toast.error('Could not load journeys', err?.error?.message); },
    });
  }

  open(id: number): void {
    this.api.automationJourney(id).subscribe({
      next: d => this.detail.set(d),
      error: err => this.toast.error('Could not open the journey', err?.error?.message),
    });
  }

  async act(action: 'pause' | 'resume' | 'stop'): Promise<void> {
    const d = this.detail();
    if (!d) return;
    if (action === 'stop' && !(await this.toast.confirm('Stop this journey?', 'Nothing more is sent to the customer in this automation; their clicks are logged but not answered.', 'Stop journey'))) return;
    this.busy.set(true);
    this.api.journeyAction(d.id, action).subscribe({
      next: r => { this.busy.set(false); this.toast.success(r.message); this.open(d.id); this.load(); },
      error: err => { this.busy.set(false); this.toast.error('Not changed', err?.error?.errors ? (Object.values(err.error.errors).flat()[0] as string) : err?.error?.message); },
    });
  }

  /** How many journeys a filter chip holds (null: not counted, e.g. "All"). */
  countOf(key: JourneyFilter | ''): number | null {
    return key ? this.counts()[key] ?? null : null;
  }

  status(s: string): { label: string; pill: string } {
    return JOURNEY_STATUS[s] ?? { label: s, pill: '' };
  }

  /** The step a journey is at, in words. */
  stepLabel(j: AutoJourney): string {
    return j.current_step ? (j.current_step.label || NODE_META[j.current_step.type].label) : '-';
  }

  messageState(m: NonNullable<AutoJourneyDetail['timeline'][number]['message']>): string {
    if (m.status === 'failed') return 'Failed';
    if (m.read_at) return 'Read';
    if (m.delivered_at) return 'Delivered';
    return m.status === 'accepted' || m.status === 'sent' ? 'Sent' : m.status;
  }

  contextEntries(d: AutoJourneyDetail): [string, string][] {
    return Object.entries(d.context ?? {}).map(([k, v]) => [k, String(v ?? '')]);
  }

  private syncUrl(): void {
    this.router.navigate([], {
      queryParams: { view: this.view() === 'logs' ? 'logs' : null, flow: this.flowId(), filter: this.filter() || null },
      replaceUrl: true,
    });
  }
}
