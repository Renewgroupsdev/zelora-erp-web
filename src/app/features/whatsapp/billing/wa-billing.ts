import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../../core/auth/auth.service';
import { BfColumns } from '../../../shared/components/bf-charts/bf-columns/bf-columns';
import { BfColumnDatum } from '../../../shared/components/bf-charts/bf-charts.model';
import { WhatsAppApiService } from '../whatsapp-api.service';
import { WhatsAppContextService } from '../whatsapp-context.service';
import {
  WaBillingAccount, WaBillingApi, WaBillingCharge, WaBillingCharges, WaBillingRate, WaBillingSummary, WaBillingSyncLog, WaPaymentConfiguration,
  WaPaymentConfigurations, WaTemplateSpend, WaWabaDetails,
} from '../whatsapp.models';

type BillingTab = 'overview' | 'activity' | 'methods' | 'accounts' | 'integrations' | 'templates' | 'allowance' | 'sync' | 'rates';
type SyncApi = 'waba' | 'payment_configurations';

type Preset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'prev' | 'custom';

/**
 * Meta Connections -> Billing & Payments. Three kinds of figure are never mixed:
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
  readonly tab = signal<BillingTab>('overview');
  readonly tabs: [BillingTab, string][] = [
    ['overview', 'Overview'], ['activity', 'Payment activity'], ['methods', 'Payment methods'], ['accounts', 'Billing accounts'], ['integrations', 'API integrations'],
    ['templates', 'Template spend'], ['allowance', 'Free service messages'], ['sync', 'Sync history'], ['rates', 'Rate card'],
  ];

  // ---- billing accounts (WABA billing fields read from Meta + staff-entered Billing Hub payment account) ----
  readonly accounts = signal<WaBillingAccount[]>([]);
  readonly accountsLoading = signal(true);
  readonly accountsError = signal<string | null>(null);
  readonly refreshingAccount = signal<number | null>(null);
  readonly editing = signal<number | null>(null);
  readonly edit = { payment_account_id: '', business_id: '', placement: 'whatsapp_ads' };
  /** The account the Billing Hub buttons and the Payment methods tab use: the header's choice, else the first one. */
  readonly current = computed(() => this.accounts().find(a => a.account_id === this.ctx.accountId()) ?? this.accounts()[0] ?? null);

  // ---- payment activity = Meta-reported charges (pricing_analytics); payment transactions have no Meta API ----
  readonly charges = signal<WaBillingCharges | null>(null);
  readonly chargesLoading = signal(false);
  readonly chargesError = signal<string | null>(null);
  readonly chargeFilter = signal({ search: '', category: '', priced: '', sort: 'date', dir: 'desc', page: 1 });
  readonly selectedCharge = signal<WaBillingCharge | null>(null);
  readonly chargeCategories = ['MARKETING', 'UTILITY', 'AUTHENTICATION', 'AUTHENTICATION_INTERNATIONAL', 'SERVICE', 'MARKETING_LITE'];
  private chargeTimer?: ReturnType<typeof setTimeout>;

  // ---- API integrations ----
  readonly apis = signal<WaBillingApi[]>([]);
  readonly waba = signal<WaWabaDetails | null>(null);
  readonly configs = signal<WaPaymentConfigurations | null>(null);
  readonly intLoading = signal(false);
  readonly intError = signal<string | null>(null);
  readonly syncingApi = signal<SyncApi | 'all' | null>(null);
  readonly viewer = signal<{ title: string; json: string | null; loading: boolean } | null>(null);
  readonly lookupBusy = signal(false);
  readonly lookupError = signal<string | null>(null);
  lookupName = '';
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
    effect(() => {
      this.tab(); this.chargeFilter(); this.ctx.accountId(); this.ctx.phoneNumberId(); this.from(); this.to();
      untracked(() => { if (this.tab() === 'activity') this.loadCharges(); });
    });
    effect(() => {
      this.tab(); this.current()?.account_id;
      untracked(() => { if (this.tab() === 'integrations') this.loadIntegrations(); });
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
    this.loadAccounts();
  }

  loadAccounts(): void {
    this.accountsLoading.set(true);
    this.api.billingAccounts().subscribe({
      next: a => { this.accounts.set(a); this.accountsError.set(null); this.accountsLoading.set(false); },
      error: e => { this.accountsError.set(e?.error?.message ?? 'Could not load the billing accounts.'); this.accountsLoading.set(false); },
    });
  }

  /** Reads the account's billing fields from Meta now; a failure keeps the previous values (the server says why). */
  refreshAccount(a: WaBillingAccount): void {
    this.refreshingAccount.set(a.account_id);
    this.api.refreshBillingAccount(a.account_id).subscribe({
      next: r => { this.replaceAccount(r.data); this.notice.set(r.message); this.refreshingAccount.set(null); },
      error: e => { this.error.set(e?.error?.message ?? 'Could not read the account from Meta.'); this.refreshingAccount.set(null); },
    });
  }

  startEdit(a: WaBillingAccount): void {
    this.edit.payment_account_id = a.payment_account_id ?? '';
    this.edit.business_id = a.business_id ?? '';
    this.edit.placement = a.placement || 'whatsapp_ads';
    this.editing.set(a.account_id);
  }

  saveAccount(a: WaBillingAccount): void {
    const clean = (v: string) => v.trim() || null;
    this.api.updateBillingAccount(a.account_id, {
      payment_account_id: clean(this.edit.payment_account_id), business_id: clean(this.edit.business_id), placement: clean(this.edit.placement),
    }).subscribe({
      next: r => { this.replaceAccount(r.data); this.editing.set(null); this.notice.set(r.message); },
      error: e => this.error.set(Object.values(e?.error?.errors ?? {}).flat().join(' ') || e?.error?.message || 'Could not save the billing account.'),
    });
  }

  private replaceAccount(a: WaBillingAccount): void {
    this.accounts.update(list => list.map(x => x.account_id === a.account_id ? a : x));
  }

  /** A short, human label for a capability status the server returns. */
  capabilityLabel(c: string | null | undefined): string {
    return ({
      AVAILABLE: 'Available', PERMISSION_REQUIRED: 'Permission required', TOKEN_EXPIRED: 'Token expired', UNSUPPORTED: 'Not supported',
      INVALID_ACCOUNT: 'Invalid account', API_ERROR: 'API error', NOT_CHECKED: 'Not checked yet',
      ACTIVE: 'Active', NOT_ACTIVE: 'Not active', NONE: 'None set up',
    } as Record<string, string>)[c ?? ''] ?? (c || 'Unknown');
  }

  capabilityClass(c: string | null | undefined): string {
    if (c === 'AVAILABLE' || c === 'ACTIVE') return 'success';
    if (c === 'API_ERROR' || c === 'NOT_CHECKED' || c === 'NOT_ACTIVE' || c === 'NONE') return 'partial';
    return 'unavailable';
  }

  // ---- API integrations (capability matrix, WABA details, WhatsApp Payments configurations) ----

  loadIntegrations(): void {
    const a = this.current();
    if (!a) return;
    this.intLoading.set(true);
    this.api.billingCapabilities(a.account_id).subscribe({
      next: c => { this.apis.set(c.apis); this.intError.set(null); this.intLoading.set(false); },
      error: e => { this.intError.set(e?.error?.message ?? 'Could not load the API status.'); this.intLoading.set(false); },
    });
    this.api.wabaDetails(a.account_id).subscribe({ next: w => this.waba.set(w), error: () => this.waba.set(null) });
    this.api.paymentConfigurations(a.account_id).subscribe({ next: p => this.configs.set(p), error: () => this.configs.set(null) });
  }

  /** Calls Meta now for one API (or all) of the current account; a failure keeps the previous values. */
  syncApi(api: SyncApi | 'all'): void {
    const a = this.current();
    if (!a) return;
    this.syncingApi.set(api);
    this.api.billingSynchronize(a.account_id, api).subscribe({
      next: r => {
        this.apis.set(r.data.apis);
        this.replaceAccount(r.data.account);
        this.notice.set(r.message);
        this.syncingApi.set(null);
        this.loadIntegrations();
      },
      error: e => { this.error.set(e?.error?.message ?? 'Could not reach Meta.'); this.syncingApi.set(null); },
    });
  }

  viewResponse(api: SyncApi): void {
    const a = this.current();
    if (!a) return;
    this.viewer.set({ title: api === 'waba' ? 'WhatsApp Business Account API' : 'WhatsApp Payment Configurations API', json: null, loading: true });
    this.api.billingApiResponse(a.account_id, api).subscribe({
      next: r => this.viewer.set({ title: this.viewer()?.title ?? '', json: r ? JSON.stringify(r, null, 2) : 'No successful response stored yet. Use “Refresh API”.', loading: false }),
      error: e => this.viewer.set({ title: this.viewer()?.title ?? '', json: e?.error?.message ?? 'Could not load the response.', loading: false }),
    });
  }

  viewConfiguration(c: WaPaymentConfiguration): void {
    this.viewer.set({ title: `Payment configuration: ${c.configuration_name ?? 'unnamed'}`, json: JSON.stringify(c, null, 2), loading: false });
  }

  /** Reads one configuration by name from Meta now (GET /{waba}/payment_configuration). */
  lookupConfiguration(): void {
    const a = this.current();
    const name = this.lookupName.trim();
    if (!a || !name) return;
    this.lookupBusy.set(true);
    this.lookupError.set(null);
    this.api.paymentConfiguration(a.account_id, name).subscribe({
      next: r => { this.lookupBusy.set(false); this.viewer.set({ title: `Meta: payment_configuration “${name}”`, json: JSON.stringify(r.items, null, 2), loading: false }); },
      error: e => { this.lookupBusy.set(false); this.lookupError.set(e?.error?.message || Object.values(e?.error?.errors ?? {}).flat().join(' ') || 'Meta did not return the configuration.'); },
    });
  }

  apiOf(key: string): WaBillingApi | undefined {
    return this.apis().find(x => x.key === key);
  }

  // ---- payment activity ----

  private chargeParams(): Record<string, string | number | null | undefined> {
    const f = this.chargeFilter();
    return { ...this.params(), search: f.search || null, category: f.category || null, priced: f.priced || null, sort: f.sort, dir: f.dir, page: f.page, per_page: 25 };
  }

  loadCharges(): void {
    if (this.from() > this.to()) return;
    clearTimeout(this.chargeTimer);
    this.chargeTimer = setTimeout(() => {
      this.chargesLoading.set(true);
      this.api.billingCharges(this.chargeParams()).subscribe({
        next: c => { this.charges.set(c); this.chargesError.set(null); this.chargesLoading.set(false); },
        error: e => { this.chargesError.set(e?.error?.message ?? 'Could not load the charges.'); this.chargesLoading.set(false); },
      });
    }, 250);
  }

  setChargeFilter(patch: Partial<{ search: string; category: string; priced: string; sort: string; dir: string; page: number }>): void {
    this.chargeFilter.update(f => ({ ...f, page: 1, ...patch }));
  }

  page(step: number): void {
    this.chargeFilter.update(f => ({ ...f, page: Math.max(1, f.page + step) }));
  }

  sortBy(col: 'date' | 'cost' | 'volume'): void {
    const f = this.chargeFilter();
    this.setChargeFilter({ sort: col, dir: f.sort === col && f.dir === 'desc' ? 'asc' : 'desc' });
  }

  chargeStatus(c: WaBillingCharge): { label: string; cls: string } {
    if (c.cost === null) return { label: 'Cost not returned', cls: 'partial' };
    return Number(c.cost) > 0 ? { label: 'Charged', cls: 'success' } : { label: 'Free', cls: 'na' };
  }

  exportCharges(): void {
    this.api.billingChargesCsv(this.chargeParams()).subscribe({
      next: blob => this.download(blob, `whatsapp-meta-charges-${this.from()}-${this.to()}.csv`),
      error: () => this.error.set('Could not export the charges.'),
    });
  }

  /** Prints the charges on screen in a plain window; values are set as text, never as HTML. */
  printCharges(): void {
    const rows = this.charges()?.rows ?? [];
    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) { this.error.set('Allow pop-ups to print the report.'); return; }
    const d = win.document;
    d.title = 'WhatsApp charges reported by Meta';
    const style = d.createElement('style');
    style.textContent = 'body{font:12px system-ui,sans-serif;margin:24px}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #ddd;padding:6px;text-align:left}td.n{text-align:right}';
    d.head.appendChild(style);
    const h = d.createElement('h2');
    h.textContent = `WhatsApp charges reported by Meta, ${this.from()} to ${this.to()}`;
    d.body.appendChild(h);
    const t = d.createElement('table');
    const head = t.insertRow();
    ['Date', 'Account', 'Business number', 'Country', 'Category', 'Type', 'Messages', 'Cost'].forEach(x => { const th = d.createElement('th'); th.textContent = x; head.appendChild(th); });
    rows.forEach(r => {
      const tr = t.insertRow();
      [r.usage_date.slice(0, 10), this.accountName(r.whatsapp_business_account_id), r.phone_number || '—', r.country || '—', r.pricing_category, r.pricing_type,
        String(r.volume), r.cost === null ? 'Not returned by Meta' : this.money(Number(r.cost), r.currency)]
        .forEach((x, i) => { const td = tr.insertCell(); td.textContent = x; if (i >= 6) td.className = 'n'; });
    });
    d.body.appendChild(t);
    const foot = d.createElement('p');
    foot.textContent = 'Source: Meta WhatsApp Business pricing analytics. Payment transactions and invoices are only in Meta Billing Hub.';
    d.body.appendChild(foot);
    win.focus();
    win.print();
  }

  private download(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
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
