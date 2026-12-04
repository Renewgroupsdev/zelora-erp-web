import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subject, debounceTime } from 'rxjs';
import { WhatsappTemplates } from '../../../pages/settings-page/whatsapp-templates/whatsapp-templates';
import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../shared/common-services/toast.service';
import { WhatsAppApiService } from '../whatsapp-api.service';
import { WhatsAppContextService } from '../whatsapp-context.service';
import { WaLanguage, WaTemplate, WaTemplateEvent, WaTemplateHealth, WaTemplateWarning } from '../whatsapp.models';
import { WaTemplatePreview, WaPreviewModel } from './wa-template-preview';

/**
 * WhatsApp Business -> Message Templates: every template of the accounts the user may see, with Meta's review status.
 * Filters by account (header switcher), category, status, language and name. Sync pulls the latest state from Meta.
 */
@Component({
  selector: 'app-wa-templates',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, WaTemplatePreview, WhatsappTemplates],
  templateUrl: './wa-templates.html',
  styleUrl: './wa-templates.scss',
})
export class WaTemplates {
  private readonly api = inject(WhatsAppApiService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  readonly ctx = inject(WhatsAppContextService);

  readonly rows = signal<WaTemplate[]>([]);
  readonly counts = signal<Record<string, number>>({});
  readonly languages = signal<WaLanguage[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly busy = signal<Record<string, boolean>>({});
  readonly page = signal(1);
  readonly lastPage = signal(1);
  readonly total = signal(0);
  readonly selected = signal<WaTemplate | null>(null);
  /** Meta's warnings (banner + attention list) and the selected template's change history. */
  readonly health = signal<WaTemplateHealth | null>(null);
  readonly attention = signal(0);
  readonly history = signal<WaTemplateEvent[]>([]);
  readonly historyLoading = signal(false);
  readonly showFlagged = signal(true);

  readonly category = signal<string>('');
  readonly status = signal<string>('');
  readonly language = signal<string>('');
  readonly search = signal<string>('');
  private readonly search$ = new Subject<string>();

  private readonly route = inject(ActivatedRoute);

  /** Inner tabs: every template, and what the ERP sends by itself (?view=automatic | types | notifications). */
  readonly views = [
    { key: 'list', label: 'All templates', icon: 'bi-collection' },
    { key: 'automatic', label: 'Automatic messages', icon: 'bi-send-check' },
    { key: 'types', label: 'Template types', icon: 'bi-diagram-3' },
    { key: 'notifications', label: 'Notifications', icon: 'bi-bell' },
  ];
  readonly canAutomate = computed(() => this.auth.hasActionAccess('manage-whatsapp-templates'));
  private readonly query = toSignal(this.route.queryParamMap);
  readonly panel = computed(() => {
    const v = this.query()?.get('view');
    return this.canAutomate() && this.views.some(x => x.key === v) ? v! : 'list';
  });
  readonly section = computed(() => (this.panel() === 'types' ? 'types' : this.panel() === 'notifications' ? 'notifications' : 'templates'));

  setView(key: string): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { view: key === 'list' ? null : key }, queryParamsHandling: 'merge' });
    if (key === 'list') this.load(); // templates may have changed on the other tabs
  }

  /** The panel moved itself to another section (e.g. "New template" on a type). */
  onSection(section: 'templates' | 'types' | 'notifications'): void {
    this.setView(section === 'templates' ? 'automatic' : section);
  }

  readonly canEdit = computed(() => this.auth.hasActionAccess('edit-whatsapp-message-templates'));
  readonly canDelete = computed(() => this.auth.hasActionAccess('delete-whatsapp-message-templates'));
  readonly canSend = computed(() => this.auth.hasActionAccess('send-whatsapp-messages'));

  /** The listed templates, one group per account (in the header switcher's order). */
  readonly groups = computed(() => {
    const order = this.ctx.accounts().map(a => a.id);
    const byAccount = new Map<number, { id: number; name: string; rows: WaTemplate[] }>();
    for (const t of this.rows()) {
      const id = t.account?.id ?? 0;
      if (!byAccount.has(id)) byAccount.set(id, { id, name: t.account?.name ?? 'No account', rows: [] });
      byAccount.get(id)!.rows.push(t);
    }
    const rank = (id: number) => (order.indexOf(id) + 1) || order.length + 1;
    return [...byAccount.values()].sort((a, b) => rank(a.id) - rank(b.id));
  });

  readonly statusChips = computed(() => {
    const c = this.counts();
    const all = Object.values(c).reduce((a, b) => a + Number(b), 0);
    return [
      { key: '', label: 'All', count: all },
      { key: 'ATTENTION', label: 'Needs attention', count: this.attention() },
      { key: 'APPROVED', label: 'Approved', count: Number(c['APPROVED'] ?? 0) },
      { key: 'PENDING', label: 'Pending', count: Number(c['PENDING'] ?? 0) + Number(c['IN_APPEAL'] ?? 0) },
      { key: 'REJECTED', label: 'Rejected', count: Number(c['REJECTED'] ?? 0) },
      { key: 'PAUSED', label: 'Paused', count: Number(c['PAUSED'] ?? 0) },
    ];
  });

  readonly preview = computed<WaPreviewModel | null>(() => {
    const t = this.selected();
    return t ? templatePreview(t) : null;
  });

  constructor() {
    effect(() => {
      // reload whenever a filter or the header account changes
      this.ctx.accountId(); this.category(); this.status(); this.language(); this.page();
      this.load();
    });
    // load() reads search(), so the effect above reloads
    this.search$.pipe(debounceTime(300)).subscribe(v => {
      this.search.set(v);
      this.page.set(1);
    });
  }

  onSearch(v: string): void {
    this.search$.next(v);
  }

  setFilter(kind: 'category' | 'status' | 'language', value: string): void {
    this[kind].set(value);
    this.page.set(1);
  }

  load(): void {
    this.loading.set(true);
    this.loadHealth();
    this.api.templates({
      account_id: this.ctx.accountId(), category: this.category(), status: this.status() === 'ATTENTION' ? '' : this.status(), attention: this.status() === 'ATTENTION' ? 1 : null, language: this.language(),
      search: this.search(), page: this.page(), per_page: 200,
    }).subscribe({
      next: r => {
        this.rows.set(r.page?.data ?? []);
        this.lastPage.set(r.page?.last_page ?? 1);
        this.total.set(r.page?.total ?? 0);
        this.counts.set(r.counts);
        this.attention.set(r.attention);
        this.languages.set(r.languages);
        this.loading.set(false);
        this.loadError.set(null);
        const sel = this.selected();
        if (sel) this.selected.set(this.rows().find(x => x.id === sel.id) ?? null);
      },
      error: err => {
        this.loading.set(false);
        this.loadError.set(err?.error?.message || 'Could not load templates.');
      },
    });
  }

  /** Reloads Meta's warnings (the banner). Runs with every list load, so a sync or a webhook shows up at once. */
  loadHealth(): void {
    this.api.templateHealth(this.ctx.accountId()).subscribe({ next: h => this.health.set(h), error: () => undefined });
  }

  /** Banner button: show only the flagged templates. */
  showAttention(): void {
    this.setFilter('status', 'ATTENTION');
  }

  /** Select a template and load what changed on it. */
  select(t: WaTemplate): void {
    this.selected.set(t);
    this.history.set([]);
    this.historyLoading.set(true);
    this.api.templateHistory(t.id).subscribe({
      next: h => { if (this.selected()?.id === t.id) this.history.set(h); this.historyLoading.set(false); },
      error: () => this.historyLoading.set(false),
    });
  }

  /** "Keep as Marketing": accept Meta's change (nothing is sent to Meta). */
  async keepCategory(t: WaTemplate, ev?: Event): Promise<void> {
    ev?.stopPropagation();
    const ok = await this.toast.confirm(`Keep "${t.name}" as ${t.category.toLowerCase()}?`, 'Marketing messages are charged at the marketing rate and are sent only to customers who agreed to receive them. The warning is hidden until Meta changes the category again.');
    if (!ok) return;
    this.run(`keep-${t.id}`, this.api.acceptTemplateCategory(t.id), r => {
      this.rows.update(rows => rows.map(x => (x.id === t.id ? r.data : x)));
      if (this.selected()?.id === t.id) this.selected.set(r.data);
      this.toast.success(r.message);
      this.load();
    });
  }

  /** Makes a Utility version: a copy with the Utility category and a new name, to be reworded and submitted to Meta for review. */
  makeUtilityVersion(t: WaTemplate, ev?: Event): void {
    ev?.stopPropagation();
    this.router.navigate(['/app/whatsapp/templates/new'], { queryParams: { from: t.id, fix: 'utility' } });
  }

  /** Banner link: open that template (it may be on another page of the list). */
  openFlagged(id: number): void {
    const row = this.rows().find(r => r.id === id);
    if (row) { this.select(row); return; }
    this.api.template(id).subscribe({ next: t => this.select(t) });
  }

  worst(t: WaTemplate): WaTemplateWarning | null {
    const w = (t.warnings ?? []).filter(x => x.severity !== 'info');
    return w.find(x => x.severity === 'error') ?? w[0] ?? null;
  }

  eventText(e: WaTemplateEvent): string {
    const label = (v: string | null) => (v ? v.replaceAll('_', ' ').toLowerCase() : 'none');
    if (e.kind === 'status') return e.from ? `Status ${label(e.from)} to ${label(e.to)}` : `Status ${label(e.to)}`;
    if (e.kind === 'category') return `Category ${label(e.from)} to ${label(e.to)}`;
    return `Quality ${label(e.from)} to ${label(e.to)}`;
  }

  syncAll(): void {
    const accounts = this.ctx.accountId() ? [this.ctx.accountId()!] : this.ctx.accounts().filter(a => a.status === 'connected').map(a => a.id);
    if (!accounts.length) {
      this.toast.info('No connected account to sync');
      return;
    }
    this.busy.update(b => ({ ...b, all: true }));
    let left = accounts.length;
    const messages: string[] = [];
    const done = () => {
      if (--left > 0) return;
      this.busy.update(b => ({ ...b, all: false }));
      this.toast.success('Templates synced from Meta', messages.join(' '));
      this.load();
    };
    accounts.forEach(id => this.api.syncAccountTemplates(id).subscribe({
      next: r => messages.push(r.message),
      error: err => { messages.push(err?.error?.message || 'One account could not be synced.'); done(); },
      complete: () => done(),
    }));
  }

  syncOne(t: WaTemplate, ev?: Event): void {
    ev?.stopPropagation();
    this.run(`sync-${t.id}`, this.api.syncTemplate(t.id), r => {
      this.rows.update(rows => rows.map(x => (x.id === t.id ? r.data : x)));
      if (this.selected()?.id === t.id) this.selected.set(r.data);
      this.toast.success(r.message);
    });
  }

  async remove(t: WaTemplate, ev?: Event): Promise<void> {
    ev?.stopPropagation();
    const ok = await this.toast.confirm(`Delete "${t.name}" (${t.language_label})?`, 'It is deleted at Meta too. The same name cannot be reused for 30 days.');
    if (!ok) return;
    this.run(`del-${t.id}`, this.api.deleteTemplate(t.id), () => {
      if (this.selected()?.id === t.id) this.selected.set(null);
      this.toast.success('Template deleted');
      this.load();
    });
  }

  edit(t: WaTemplate, ev?: Event): void {
    ev?.stopPropagation();
    this.router.navigate(['/app/whatsapp/templates', t.id, 'edit']);
  }

  /** A copy to submit as a new template (Meta needs a new name; useful to change a category or language). */
  duplicate(t: WaTemplate, ev?: Event): void {
    ev?.stopPropagation();
    this.router.navigate(['/app/whatsapp/templates/new'], { queryParams: { from: t.id, ...(t.category === 'AUTHENTICATION' ? { kind: 'authentication' } : {}) } });
  }

  view(t: WaTemplate, ev?: Event): void {
    ev?.stopPropagation();
    this.select(t);
  }

  /** "Image header · footer · 3 buttons (2 quick reply, 1 website)" for the row. */
  anatomy(t: WaTemplate): { header: string; footer: string | null; buttons: string | null } {
    const comps = t.components ?? [];
    const find = (type: string) => comps.find((c: any) => String(c.type).toUpperCase() === type);
    const header = find('HEADER');
    const footer = find('FOOTER');
    const buttons: any[] = find('BUTTONS')?.buttons ?? [];
    const kinds: Record<string, string> = { QUICK_REPLY: 'quick reply', URL: 'website', PHONE_NUMBER: 'call', COPY_CODE: 'copy code', OTP: 'code', FLOW: 'flow' };
    const counts = buttons.reduce((acc: Record<string, number>, b: any) => { const k = kinds[String(b.type).toUpperCase()] ?? 'button'; acc[k] = (acc[k] ?? 0) + 1; return acc; }, {});
    return {
      header: header ? `${String(header.format ?? 'TEXT').charAt(0)}${String(header.format ?? 'TEXT').slice(1).toLowerCase()} header` : 'No header',
      footer: footer?.text ?? (footer?.code_expiration_minutes ? `Expires in ${footer.code_expiration_minutes} min` : null),
      buttons: buttons.length ? `${buttons.length} button${buttons.length > 1 ? 's' : ''} (${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')})` : null,
    };
  }

  send(t: WaTemplate, ev?: Event): void {
    ev?.stopPropagation();
    this.router.navigate(['/app/whatsapp/send'], { queryParams: { template: t.id } });
  }

  statusTone(s: string): string {
    return s === 'APPROVED' ? 'green' : s === 'REJECTED' || s === 'DISABLED' || s === 'DELETED' ? 'red' : s === 'PAUSED' ? 'orange' : 'blue';
  }

  private run<T>(key: string, obs: import('rxjs').Observable<T>, done: (v: T) => void): void {
    this.busy.update(b => ({ ...b, [key]: true }));
    obs.subscribe({
      next: v => { this.busy.update(b => ({ ...b, [key]: false })); done(v); },
      error: err => { this.busy.update(b => ({ ...b, [key]: false })); this.toast.error('Could not complete the action', err?.error?.message || 'Try again.'); },
    });
  }
}

/** Preview model of a stored template (examples fill the variables). */
export function templatePreview(t: WaTemplate, businessName?: string | null): WaPreviewModel {
  const comps = t.components ?? [];
  const find = (type: string) => comps.find((c: any) => String(c.type).toUpperCase() === type);
  const header = find('HEADER');
  const body = find('BODY');
  const footer = find('FOOTER');
  const buttons = find('BUTTONS');

  if (t.category === 'AUTHENTICATION') {
    const btn = buttons?.buttons?.[0] ?? {};
    return {
      body: '', businessName,
      auth: {
        otpType: String(btn.otp_type ?? 'COPY_CODE').toUpperCase(),
        securityRecommendation: body?.add_security_recommendation ?? /security/i.test(body?.text ?? ''),
        expiryMinutes: footer?.code_expiration_minutes ?? null,
        buttonText: btn.text ?? 'Copy code',
        autofillText: btn.autofill_text ?? 'Autofill',
      },
    };
  }

  return {
    businessName,
    header: header ? { format: String(header.format ?? 'TEXT').toUpperCase(), text: header.text, mediaUrl: header.example?.header_url?.[0] ?? null } : null,
    body: body?.text ?? t.body ?? '',
    footer: footer?.text ?? null,
    buttons: (buttons?.buttons ?? []).map((b: any) => ({ type: String(b.type).toUpperCase(), text: b.text })),
  };
}
