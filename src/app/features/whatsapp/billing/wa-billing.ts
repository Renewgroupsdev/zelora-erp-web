import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../../core/auth/auth.service';
import { BfColumns } from '../../../shared/components/bf-charts/bf-columns/bf-columns';
import { BfColumnDatum } from '../../../shared/components/bf-charts/bf-charts.model';
import { WhatsAppApiService } from '../whatsapp-api.service';
import { WhatsAppContextService } from '../whatsapp-context.service';
import { WaBillingRate, WaBillingSummary, WaBillingSyncLog, WaTemplateSpend } from '../whatsapp.models';

type Preset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'prev' | 'custom';

/**
 * Meta Connections -> Billing & Usage. Three kinds of figure are never mixed:
 *   Meta confirmed  read from Meta's analytics (pricing_analytics / template_analytics) by the server;
 *   Estimated       our delivery receipts x the rate card entered here;
 *   Unavailable     what Meta documents no API for (balance, funding, payment methods): Billing Hub only.
 * The account / number come from the Meta Connections header switcher.
 */
@Component({
  selector: 'app-wa-billing',
  standalone: true,
  imports: [CommonModule, FormsModule, BfColumns],
  templateUrl: './wa-billing.html',
  styleUrl: './wa-billing.scss',
})
export class WaBilling {
  private readonly api = inject(WhatsAppApiService);
  private readonly auth = inject(AuthService);
  readonly ctx = inject(WhatsAppContextService);

  readonly canManage = computed(() => this.auth.hasActionAccess('manage-whatsapp-accounts'));
  readonly presets: { k: Preset; l: string }[] = [
    { k: 'today', l: 'Today' }, { k: 'yesterday', l: 'Yesterday' }, { k: '7d', l: 'Last 7 days' }, { k: '30d', l: 'Last 30 days' },
    { k: 'month', l: 'This month' }, { k: 'prev', l: 'Previous month' }, { k: 'custom', l: 'Custom' },
  ];
  readonly categories = ['marketing', 'utility', 'authentication', 'authentication-international', 'service', 'marketing_lite'];

  readonly preset = signal<Preset>('month');
  readonly from = signal(this.iso(this.startOfMonth(new Date())));
  readonly to = signal(this.iso(new Date()));
  readonly summary = signal<WaBillingSummary | null>(null);
  readonly templates = signal<WaTemplateSpend | null>(null);
  readonly logs = signal<WaBillingSyncLog[]>([]);
  readonly rates = signal<WaBillingRate[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly syncing = signal(false);
  readonly notice = signal<string | null>(null);
  readonly tab = signal<'overview' | 'templates' | 'allowance' | 'sync' | 'rates'>('overview');
  readonly search = signal('');
  readonly rate = { category: 'marketing', rate: null as number | null, effective_from: this.iso(new Date()), company: false };

  readonly filteredTemplates = computed(() => {
    const q = this.search().trim().toLowerCase();
    return (this.templates()?.rows ?? []).filter(r => !q || r.template_name.toLowerCase().includes(q));
  });

  /** Daily Meta-confirmed spend for the chart: rows without a cost are left out, never drawn as zero. */
  readonly dailyChart = computed<BfColumnDatum[]>(() => {
    const days = new Map<string, number>();
    for (const d of this.summary()?.meta_confirmed.daily ?? []) {
      if (d.cost !== null) days.set(d.date, (days.get(d.date) ?? 0) + d.cost);
    }
    return [...days.entries()].map(([label, a]) => ({ label: label.slice(5), a }));
  });
  readonly confirmedTotal = computed(() => {
    const rows = this.summary()?.meta_confirmed.by_category ?? [];
    return rows.length && rows.every(r => r.cost !== null) ? rows.reduce((t, r) => t + (r.cost ?? 0), 0) : null;
  });
  readonly confirmedVolume = computed(() => (this.summary()?.meta_confirmed.by_category ?? []).reduce((t, r) => t + r.volume, 0));
  readonly currency = computed(() => this.summary()?.meta_confirmed.by_category.find(r => r.currency)?.currency ?? this.templates()?.rows.find(r => r.meta_confirmed?.currency)?.meta_confirmed?.currency ?? 'INR');
  readonly syncStatus = computed(() => this.summary()?.status.last_syncs ?? []);
  readonly lastSyncedAt = computed(() => this.syncStatus().map(s => s.finished_at).filter(Boolean).sort().pop() ?? null);

  constructor() {
    this.ctx.load();
    effect(() => {
      this.ctx.accountId(); this.ctx.phoneNumberId(); this.from(); this.to();
      untracked(() => this.load());
    });
  }

  private iso(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private startOfMonth(d: Date): Date {
    return new Date(d.getFullYear(), d.getMonth(), 1);
  }

  setPreset(p: Preset): void {
    this.preset.set(p);
    const now = new Date();
    const day = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
    if (p === 'today') { this.from.set(this.iso(now)); this.to.set(this.iso(now)); }
    else if (p === 'yesterday') { this.from.set(this.iso(day(1))); this.to.set(this.iso(day(1))); }
    else if (p === '7d') { this.from.set(this.iso(day(6))); this.to.set(this.iso(now)); }
    else if (p === '30d') { this.from.set(this.iso(day(29))); this.to.set(this.iso(now)); }
    else if (p === 'month') { this.from.set(this.iso(this.startOfMonth(now))); this.to.set(this.iso(now)); }
    else if (p === 'prev') {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      this.from.set(this.iso(start)); this.to.set(this.iso(new Date(now.getFullYear(), now.getMonth(), 0)));
    }
  }

  private params() {
    return { from: this.from(), to: this.to(), account_id: this.ctx.accountId(), phone_number_id: this.ctx.phoneNumberId() };
  }

  load(): void {
    if (this.from() > this.to()) { this.error.set('The start date must not be after the end date.'); return; }
    this.loading.set(true);
    this.api.billingSummary(this.params()).subscribe({
      next: s => { this.summary.set(s); this.error.set(null); this.loading.set(false); },
      error: e => { this.error.set(e?.error?.message ?? 'Could not load billing data.'); this.loading.set(false); },
    });
    this.api.billingTemplates(this.params()).subscribe({ next: t => this.templates.set(t), error: () => this.templates.set(null) });
    this.api.billingSyncLogs(this.ctx.accountId()).subscribe({ next: l => this.logs.set(l), error: () => this.logs.set([]) });
    this.api.billingRates().subscribe({ next: r => this.rates.set(r), error: () => this.rates.set([]) });
  }

  /** Refresh asks Meta again (queued on the server) for the chosen account, or every account when "All" is selected. */
  refreshFromMeta(): void {
    const ids = this.ctx.accountId() ? [this.ctx.accountId()!] : this.ctx.accounts().map(a => a.id);
    if (!ids.length) return;
    this.syncing.set(true);
    let pending = ids.length;
    const done = () => { if (--pending === 0) { this.syncing.set(false); this.notice.set('Synchronisation queued. Reload in a minute to see what Meta returned.'); } };
    ids.forEach(id => this.api.billingSync(id).subscribe({ next: done, error: e => { this.error.set(e?.error?.message ?? 'Could not start the synchronisation.'); done(); } }));
  }

  exportCsv(): void {
    this.api.billingTemplatesCsv(this.params()).subscribe(blob => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `whatsapp-template-spend-${this.from()}-${this.to()}.csv`; a.click();
      URL.revokeObjectURL(url);
    });
  }

  saveRate(): void {
    if (this.rate.rate === null || this.rate.rate < 0) return;
    this.api.saveBillingRate({
      account_id: this.rate.company ? null : this.ctx.accountId(), category: this.rate.category, rate: this.rate.rate, effective_from: this.rate.effective_from,
    }).subscribe({
      next: () => { this.rate.rate = null; this.notice.set('Rate saved.'); this.load(); },
      error: e => this.error.set(e?.error?.message ?? Object.values(e?.error?.errors ?? {}).flat().join(' ') ?? 'Could not save the rate.'),
    });
  }

  deleteRate(r: WaBillingRate): void {
    this.api.deleteBillingRate(r.id).subscribe({ next: () => this.load(), error: e => this.error.set(e?.error?.message ?? 'Could not remove the rate.') });
  }

  money(v: number | null | undefined, cur?: string | null): string {
    if (v === null || v === undefined) return 'Not available';
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur || this.currency() || 'INR', maximumFractionDigits: 4 }).format(v);
  }

  accountName(id: number): string {
    return this.ctx.accounts().find(a => a.id === id)?.name ?? `Account ${id}`;
  }

  categoryRows(r: WaTemplateSpend['rows'][number]) {
    return Object.entries(r.by_category).map(([name, v]) => ({ name, ...v }));
  }
}
