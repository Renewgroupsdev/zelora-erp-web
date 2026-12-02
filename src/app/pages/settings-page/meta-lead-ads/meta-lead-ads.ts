import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiDataService } from '../../../core/http/api.service';
import { BranchOptionsService, parseUnitKey } from '../../../shared/common-services/branch-options.service';
import {
  MetaApp,
  MetaAdAccount,
  MetaAppCredentials,
  MetaAvailablePage,
  MetaConnection,
  MetaAdRow,
  MetaHealth,
  MetaIntegrationService,
  MetaMapping,
  MetaOverview,
  MetaTestResult,
} from '../../../shared/common-services/meta-integration.service';
import { ApiRoutesConstants } from '../../../shared/common-services/api-route-constants';
import { ToastService } from '../../../shared/common-services/toast.service';
import { AutoModuleTabs } from '../../../shared/components/module-tabs/auto-module-tabs';
import { PageLoader } from '../../../shared/components/page-loader/page-loader';

/** A Page's ads, grouped by campaign for the card. */
interface AdCampaign { key: string; name: string; leads: number; ads: (MetaAdRow & { key: string })[]; }
interface PageAdsView { loading: boolean; error: string | null; adAccountId: string | null; total: number; adCount: number; campaigns: AdCampaign[]; }

interface SourceOption { id: number; source_name: string; }

/** What the administrator is editing for one Page / one Page that is about to be connected. */
interface MappingDraft { branchKey: string; sourceId: number | null; adAccountId: string; }

/**
 * Settings -> Meta Lead Ads. Connects Facebook Pages (Facebook login, server-side token storage), maps each Page /
 * Instant Form to an ERP branch and lead source, shows token / permission / webhook health that Meta itself confirmed,
 * and links to the activity log. The browser never receives a Meta access token.
 */
@Component({
  selector: 'app-meta-lead-ads',
  standalone: true,
  imports: [PageLoader, CommonModule, FormsModule, RouterLink, AutoModuleTabs],
  templateUrl: './meta-lead-ads.html',
  styleUrl: './meta-lead-ads.scss',
})
export class MetaLeadAds implements OnInit, OnDestroy {
  private readonly meta = inject(MetaIntegrationService);
  private readonly api = inject(ApiDataService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly branchOptions = inject(BranchOptionsService);

  readonly overview = signal<MetaOverview | null>(null);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly sources = signal<SourceOption[]>([]);

  /** Pages the authorised Facebook account may manage (null = the picker is closed). */
  readonly pickerAccount = signal<string | null>(null);
  readonly pickerPages = signal<MetaAvailablePage[] | null>(null);
  readonly pickerLoading = signal(false);
  /** Ad accounts of the signed-in Facebook login (to choose one per Page), and why the list may be empty. */
  readonly pickerAdAccounts = signal<MetaAdAccount[]>([]);
  readonly pickerAdNote = signal<string | null>(null);

  /** "Connect Meta account" panel: which Meta app to sign in with ('new' = typed below, 'env' = the server .env app, else a saved app's id). */
  readonly connectOpen = signal(false);
  readonly appChoice = signal<string>('new');
  readonly showSecret = signal(false);
  readonly appError = signal<string | null>(null);
  appForm = { label: '', app_id: '', app_secret: '', login_config_id: '' };

  /** Server-level settings that still come from .env (the Meta App ID / Secret are entered in the panel instead). */
  readonly serverMissing = computed(() => (this.overview()?.missing_config ?? []).filter((n) => n !== 'META_APP_ID' && n !== 'META_APP_SECRET'));

  readonly busy = signal<Record<string, boolean>>({});
  readonly testResults = signal<Record<number, MetaTestResult>>({});
  readonly expanded = signal<Record<number, boolean>>({});
  /** Ads that brought leads, per connected Page (loaded with the overview), and which Pages show every campaign. */
  readonly pageAds = signal<Record<number, PageAdsView>>({});
  readonly adsAll = signal<Record<number, boolean>>({});

  /** Draft mapping per connection id, and per Page id while picking. */
  readonly drafts: Record<number, MappingDraft> = {};
  readonly pickDrafts: Record<string, MappingDraft> = {};
  readonly formDrafts: Record<number, MappingDraft> = {};

  ngOnInit(): void {
    this.branchOptions.load().subscribe();
    this.api.GET(`${ApiRoutesConstants.Source_List_Options}?per_page=200`).subscribe({
      next: (res: any) => this.sources.set((res?.data?.data ?? res?.data ?? []) as SourceOption[]),
    });
    this.listenForFacebookResult();
    this.handleReturnFromFacebook();
    this.load();
  }

  ngOnDestroy(): void {
    this.channel?.close();
  }

  // ---- loading ----

  load(): void {
    this.loading.set(true);
    this.meta.overview().subscribe({
      next: (o) => {
        this.setOverview(o);
        this.loading.set(false);
        this.loadError.set(null);
      },
      error: (err) => {
        this.loading.set(false);
        this.loadError.set(err?.error?.message || 'Could not load the Meta integration status.');
      },
    });
  }

  private setOverview(o: MetaOverview): void {
    this.overview.set(o);
    o.connections.forEach((c) => this.seedDraft(c));
    o.connections.filter((c) => c.status === 'connected').forEach((c) => this.loadAds(c.id));
  }

  /** Reads the ads / campaigns behind one Page's leads (from the leads already imported) and groups them by campaign. */
  loadAds(id: number): void {
    this.pageAds.update((m) => ({ ...m, [id]: { ...(m[id] ?? { adAccountId: null, total: 0, adCount: 0, campaigns: [] }), loading: true, error: null } }));
    this.meta.pageAds(id).subscribe({
      next: (res) => {
        const groups = new Map<string, AdCampaign>();
        for (const a of res.ads) {
          const key = a.campaign_id || a.ad_id || 'none';
          const name = a.campaign_name || (a.campaign_id ? 'Campaign ' + a.campaign_id : 'Leads without an ad (Page form)');
          const g = groups.get(key) ?? { key, name, leads: 0, ads: [] };
          g.leads += a.leads;
          g.ads.push({ ...a, key: (a.ad_id || 'none') + '|' + (a.adset_name || '') });
          groups.set(key, g);
        }
        const campaigns = [...groups.values()].sort((x, y) => y.leads - x.leads);
        this.pageAds.update((m) => ({ ...m, [id]: { loading: false, error: null, adAccountId: res.ad_account_id, total: res.total_leads, adCount: res.ads.length, campaigns } }));
      },
      error: (err) => this.pageAds.update((m) => ({ ...m, [id]: { loading: false, error: this.errorText(err), adAccountId: null, total: 0, adCount: 0, campaigns: [] } })),
    });
  }

  visibleCampaigns(id: number): AdCampaign[] {
    const all = this.pageAds()[id]?.campaigns ?? [];
    return this.adsAll()[id] ? all : all.slice(0, 3);
  }

  toggleAds(id: number): void {
    this.adsAll.update((a) => ({ ...a, [id]: !a[id] }));
  }

  private replaceConnection(updated: MetaConnection): void {
    const o = this.overview();
    if (!o) return;
    this.overview.set({ ...o, connections: o.connections.map((c) => (c.id === updated.id ? updated : c)) });
    this.seedDraft(updated);
  }

  private seedDraft(c: MetaConnection): void {
    this.drafts[c.id] = { branchKey: c.branch?.key ?? '', sourceId: c.source_id, adAccountId: c.ad_account_id ?? '' };
    c.forms.forEach((f) => (this.formDrafts[f.id] = { branchKey: f.branch?.key ?? '', sourceId: f.source_id, adAccountId: '' }));
  }

  /**
   * Facebook sign-in runs in a second browser tab. When Facebook sends that tab back here with ?meta=authorized|error,
   * it hands the result to the first tab (BroadcastChannel) and closes itself. If the first tab is gone, the
   * returning tab handles the result itself.
   */
  private channel: BroadcastChannel | null = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('meta-oauth');

  private listenForFacebookResult(): void {
    if (!this.channel) return;
    this.channel.onmessage = (e: MessageEvent) => {
      if (e.data?.type !== 'result') return;
      this.channel?.postMessage({ type: 'ack' });
      this.setBusy('auth', false);
      this.applyFacebookResult(String(e.data.result), e.data.message ?? null);
      this.load();
    };
  }

  /** True when another open tab took the result. */
  private handOverToFirstTab(result: string, message: string | null): Promise<boolean> {
    const ch = this.channel;
    if (!ch) return Promise.resolve(false);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { ch.removeEventListener('message', onAck); resolve(false); }, 800);
      const onAck = (e: MessageEvent) => {
        if (e.data?.type !== 'ack') return;
        clearTimeout(timer);
        ch.removeEventListener('message', onAck);
        resolve(true);
      };
      ch.addEventListener('message', onAck);
      ch.postMessage({ type: 'result', result, message });
    });
  }

  private applyFacebookResult(result: string, message: string | null): void {
    if (result === 'authorized') {
      this.toast.success('Facebook account authorised', 'Now choose the Page to connect.');
      this.openPicker();
    } else {
      this.toast.error('Facebook sign-in failed', message || 'Access was not granted.');
    }
  }

  /** Facebook sends the browser back here with ?meta=authorized|error. */
  private handleReturnFromFacebook(): void {
    const q = this.route.snapshot.queryParamMap;
    const result = q.get('meta');
    if (!result) return;
    const message = q.get('message');

    this.router.navigate([], { queryParams: {}, replaceUrl: true });
    void this.handOverToFirstTab(result, message).then((handedOver) => {
      if (handedOver) window.close(); // this was the extra tab: the first tab continues
      else this.applyFacebookResult(result, message);
    });
  }

  // ---- authorisation + Page picker ----

  /** Opens the "Connect a Meta app" panel with the most useful choice preselected (a saved app, else the .env app, else a new one). */
  openConnect(): void {
    const o = this.overview();
    this.appChoice.set(o?.apps.length ? String(o.apps[0].id) : o?.env_app ? 'env' : 'new');
    this.appError.set(null);
    this.showSecret.set(false);
    this.connectOpen.set(true);
  }

  closeConnect(): void {
    this.connectOpen.set(false);
    this.appForm = { label: '', app_id: '', app_secret: '', login_config_id: '' };
    this.appError.set(null);
  }

  /** What the panel asks the server to connect with: a saved app, the .env app ({}), or the App ID / Secret / Configuration ID typed here. */
  private credentials(): MetaAppCredentials | null {
    const choice = this.appChoice();
    if (choice === 'env') return {};
    if (choice !== 'new') return { meta_app_id: Number(choice) };

    const f = this.appForm;
    const appId = f.app_id.trim();
    const secret = f.app_secret.trim();
    if (!/^\d{5,30}$/.test(appId)) { this.appError.set('Enter the App ID: a number from Meta App → Settings → Basic.'); return null; }
    if (secret.length < 16) { this.appError.set('Enter the App Secret from Meta App → Settings → Basic.'); return null; }
    const config = f.login_config_id.trim();
    if (config && !/^\d{5,30}$/.test(config)) { this.appError.set('The Configuration ID is a number (Facebook Login for Business → Configurations). Leave it empty for classic Facebook Login.'); return null; }

    return { app_id: appId, app_secret: secret, login_config_id: config || null, label: f.label.trim() || null };
  }

  connectAccount(): void {
    this.appError.set(null);
    const credentials = this.credentials();
    if (!credentials) return;
    this.startFacebook(credentials);
  }

  /** Removes a saved Meta app (the server refuses while Pages are still connected through it). */
  async deleteApp(app: MetaApp): Promise<void> {
    const ok = await this.toast.confirm(`Remove ${app.label || 'App ' + app.app_id}?`, 'Its App Secret is deleted from the server. Facebook Pages are not affected.', 'Yes, remove');
    if (!ok) return;
    this.setBusy('app:' + app.id, true);
    this.meta.deleteApp(app.id).subscribe({
      next: () => { this.setBusy('app:' + app.id, false); this.toast.success('Meta app removed'); if (this.appChoice() === String(app.id)) this.appChoice.set('new'); this.load(); },
      error: (err) => { this.setBusy('app:' + app.id, false); this.toast.error('Could not remove the app', this.errorText(err)); },
    });
  }

  private startFacebook(credentials: MetaAppCredentials): void {
    // Open the tab now (inside the click) so the pop-up blocker allows it; it is pointed at Facebook once the URL arrives.
    const tab = window.open('', '_blank');
    this.setBusy('auth', true);
    this.meta.startAuthorization(credentials).subscribe({
      next: (url) => {
        this.setBusy('auth', false);
        this.appForm.app_secret = ''; // the secret now lives on the server only
        this.connectOpen.set(false);
        if (tab) tab.location.href = url;
        else window.location.href = url; // pop-ups blocked: fall back to this tab
      },
      error: (err) => {
        tab?.close();
        this.setBusy('auth', false);
        const message = this.errorText(err);
        this.appError.set(message); // shown in the panel next to the fields
        this.toast.error('Cannot start Meta sign-in', message);
      },
    });
  }

  /** Empty Page list: Meta reuses the saved (empty) grant on "Continue", so drop it first, then sign in again. */
  resetAndSignIn(): void {
    this.setBusy('auth', true);
    this.meta.resetAuthorization().subscribe({
      next: () => {
        this.setBusy('auth', false);
        this.closePicker();
        // sign in again with the Meta app this authorisation was made with (no need to type its secret again)
        const appId = this.overview()?.authorized_app_id;
        this.startFacebook(appId ? { meta_app_id: appId } : {});
      },
      error: (err) => {
        this.setBusy('auth', false);
        this.toast.error('Cannot reset the Facebook sign-in', err?.error?.message || 'Please try again.');
      },
    });
  }

  /** The saved connection of a Page shown in the picker (for the read-only summary of a Page that is already connected). */
  connectionOf(pageId: string) {
    return this.overview()?.connections.find((c) => c.page_id === pageId && c.status === 'connected') ?? null;
  }

  openPicker(): void {
    this.pickerLoading.set(true);
    this.pickerPages.set(null);
    this.meta.availablePages().subscribe({
      next: (res) => {
        this.pickerLoading.set(false);
        this.pickerAccount.set(res.account ?? 'Facebook account');
        this.pickerPages.set(res.pages);
        this.pickerAdAccounts.set(res.ad_accounts ?? []);
        this.pickerAdNote.set(res.ad_accounts_note ?? null);
        res.pages.forEach((p) => (this.pickDrafts[p.page_id] ??= { branchKey: '', sourceId: null, adAccountId: '' }));
      },
      error: (err) => {
        this.pickerLoading.set(false);
        this.toast.error('Cannot list Pages', err?.error?.message || 'Authorise with Facebook again.');
      },
    });
  }

  closePicker(): void {
    this.pickerAccount.set(null);
    this.pickerPages.set(null);
    this.pickerAdAccounts.set([]);
    this.pickerAdNote.set(null);
  }

  connectPage(page: MetaAvailablePage): void {
    const draft = this.pickDrafts[page.page_id];
    this.setBusy('connect:' + page.page_id, true);
    this.meta.connect(page.page_id, { ...this.toMapping(draft), ad_account_id: draft.adAccountId.trim() || null }).subscribe({
      next: ({ connection, warnings }) => {
        this.setBusy('connect:' + page.page_id, false);
        warnings.length
          ? this.toast.warning(`${connection.page_name} connected with warnings`, warnings.join('\n'))
          : this.toast.success(`${connection.page_name} connected`);
        this.load();
        this.openPicker();
      },
      error: (err) => {
        this.setBusy('connect:' + page.page_id, false);
        this.toast.error('Could not connect the Page', this.errorText(err));
      },
    });
  }

  // ---- per-Page actions ----

  toggleImport(c: MetaConnection): void {
    this.setBusy('import:' + c.id, true);
    this.meta.update(c.id, { import_enabled: !c.import_enabled }).subscribe({
      next: (u) => { this.setBusy('import:' + c.id, false); this.replaceConnection(u); },
      error: (err) => { this.setBusy('import:' + c.id, false); this.toast.error('Could not change import', this.errorText(err)); },
    });
  }

  saveMapping(c: MetaConnection): void {
    this.setBusy('save:' + c.id, true);
    const d = this.drafts[c.id];
    this.meta.update(c.id, { ...this.toMapping(d), ad_account_id: d.adAccountId.trim() || null }).subscribe({
      next: (u) => { this.setBusy('save:' + c.id, false); this.replaceConnection(u); this.toast.success('Mapping saved'); },
      error: (err) => { this.setBusy('save:' + c.id, false); this.toast.error('Could not save', this.errorText(err)); },
    });
  }

  saveFormMapping(c: MetaConnection, formId: number): void {
    this.setBusy('form:' + formId, true);
    this.meta.updateForm(c.id, formId, this.toMapping(this.formDrafts[formId])).subscribe({
      next: (u) => { this.setBusy('form:' + formId, false); this.replaceConnection(u); this.toast.success('Form mapping saved'); },
      error: (err) => { this.setBusy('form:' + formId, false); this.toast.error('Could not save', this.errorText(err)); },
    });
  }

  testConnection(c: MetaConnection): void {
    this.setBusy('test:' + c.id, true);
    this.meta.test(c.id).subscribe({
      next: (result) => {
        this.setBusy('test:' + c.id, false);
        this.testResults.update((r) => ({ ...r, [c.id]: result }));
        this.replaceConnection(result.connection);
      },
      error: (err) => { this.setBusy('test:' + c.id, false); this.toast.error('Test failed', this.errorText(err)); },
    });
  }

  refreshForms(c: MetaConnection): void {
    this.setBusy('forms:' + c.id, true);
    this.meta.refreshForms(c.id).subscribe({
      next: ({ connection, message }) => { this.setBusy('forms:' + c.id, false); this.replaceConnection(connection); this.toast.info('Forms', message); },
      error: (err) => { this.setBusy('forms:' + c.id, false); this.toast.error('Could not refresh forms', this.errorText(err)); },
    });
  }

  async disconnect(c: MetaConnection): Promise<void> {
    const ok = await this.toast.confirm(
      `Disconnect ${c.page_name}?`,
      'Lead import stops for this Page and its stored access token is deleted. Imported leads are kept. You can reconnect it later.',
      'Yes, disconnect',
    );
    if (!ok) return;

    this.setBusy('disc:' + c.id, true);
    this.meta.disconnect(c.id).subscribe({
      next: (u) => { this.setBusy('disc:' + c.id, false); this.replaceConnection(u); this.toast.success('Page disconnected'); },
      error: (err) => { this.setBusy('disc:' + c.id, false); this.toast.error('Could not disconnect', this.errorText(err)); },
    });
  }

  toggleExpanded(c: MetaConnection): void {
    this.expanded.update((e) => ({ ...e, [c.id]: !e[c.id] }));
  }

  copy(text: string | null | undefined): void {
    if (text) navigator.clipboard?.writeText(text).then(() => this.toast.info('Copied'), () => undefined);
  }

  // ---- view helpers ----

  isBusy(key: string): boolean { return !!this.busy()[key]; }

  healthLabel(h: MetaHealth): string {
    return { healthy: 'Healthy', attention: 'Needs verification', error: 'Problem', disconnected: 'Disconnected' }[h];
  }

  healthClass(h: MetaHealth): string {
    return { healthy: 'ok', attention: 'warn', error: 'bad', disconnected: '' }[h];
  }

  tokenLabel(c: MetaConnection): string {
    return { unknown: 'Not verified yet', active: 'Valid', invalid: 'Invalid / revoked', permission_missing: 'Permission missing' }[c.token_status];
  }

  tokenClass(c: MetaConnection): string {
    return { unknown: 'warn', active: 'ok', invalid: 'bad', permission_missing: 'bad' }[c.token_status];
  }

  eventCount(c: MetaConnection, ...statuses: string[]): number {
    return statuses.reduce((n, s) => n + ((c.events as Record<string, number>)[s] ?? 0), 0);
  }

  needsAttention(c: MetaConnection): number {
    return this.eventCount(c, 'needs_review', 'permission_issue', 'failed', 'retry_pending');
  }

  units() { return this.branchOptions.options(); }

  private toMapping(d: MappingDraft): MetaMapping {
    const unit = parseUnitKey(d.branchKey);

    return { branch_type: unit?.type ?? null, branch_id: unit?.id ?? null, source_id: d.sourceId ? Number(d.sourceId) : null };
  }

  private setBusy(key: string, value: boolean): void {
    this.busy.update((b) => ({ ...b, [key]: value }));
  }

  private errorText(err: any): string {
    const errors = err?.error?.errors;
    const first = errors ? (Object.values(errors)[0] as string[] | undefined)?.[0] : null;

    return first || err?.error?.message || 'Please try again.';
  }
}
